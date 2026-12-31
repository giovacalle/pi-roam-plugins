#!/usr/bin/env python3
"""Live subscription plan usage for Claude, ChatGPT and Antigravity, plus
OpenRouter credits, as JSON.

    usage.py                      cached result (refetched when older than --max-age)
    usage.py --max-age 0          always fetch
    usage.py --text               human-readable lines instead of JSON
    usage.py --credentials-stdin  read OpenRouter / ChatGPT credentials as JSON on stdin

Output: {"at": ms, "providers": {name: {"at": ms, "windows": [...], "note"?: str} | {"error": str}}}
Each window: {"name": "5h" | "7d" | "weekly" | ..., "group"?: str, "used": 0..1, "resetsAt"?: ms}.
A provider's "note" is one extra line of facts its bars cannot carry (OpenRouter's amounts).

claude: GET api.anthropic.com/api/oauth/usage (the endpoint behind Claude Code's
/usage; undocumented) with Claude Code's OAuth token from the macOS keychain (or
~/.claude/.credentials.json on Linux). An expired token is refreshed here as Claude Code
does it (its OAuth client, under its refresh locks) and written back where Claude Code reads
it, so readings stay live while Claude Code goes unused.
antigravity: a short-lived agy ACP server ($AGY_ACP_BIN, defaulting to
~/.local/opt/agy-acp/current/agy_acp_server.par) answering its own `/usage` command, which
spends no quota. Takes ~10 s. It signs in with the Google login of Pi Roam's `antigravity`
plugin when there is one, else with the server's own (keychain or ~/.gemini).
openrouter: GET openrouter.ai/api/v1/credits and /api/v1/key with the API key from Pi Roam's
signed-in OpenRouter provider, handed over as JSON on stdin by the plugin's server facet
(`{"openrouter": {"key": "..."}}`). A balance, not a plan: credits are lifetime top-ups
minus lifetime spend, so the facts ride on the note (balance left, this month's spend) and
only a per-key spend cap draws a bar.
chatgpt: GET chatgpt.com/backend-api/wham/usage with the bearer token from Pi Roam's
signed-in ChatGPT provider, handed over as JSON on stdin by the plugin's server facet
(`{"chatgpt": {"access": "...", "accountId"?: "..."}}`). Pi Roam refreshes the token when
authorizing, so this script never refreshes or writes credentials back.

Providers are fetched in parallel; one failing never hides the others. The cache lives in
~/Library/Caches/pi-roam-status-bar/usage.json on macOS and
${XDG_CACHE_HOME:-~/.cache}/pi-roam-status-bar/usage.json elsewhere.

What is printed adjusts any cached window past its reset to {"used": 0, "estimated": true}
without resetsAt (see shown()).
"""
import argparse
import base64
import json
import os
import re
import shutil
import signal
import subprocess
import sys
import tempfile
import threading
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone

HOME = os.path.expanduser("~")
AGY_TIMEOUT = 40
BAD_TOKEN_RE = re.compile(r"[\s\x00-\x1f\x7f]")
BEARER_RE = re.compile(r"(?i)\b(Bearer)\s+[^\s,;\"'<>()\[\]{}]+")
ERROR_LIMIT = 160

_SECRETS = set()
_SECRETS_LOCK = threading.Lock()


class MissingCredentials(RuntimeError):
    """Raised when a provider has no credentials for this run."""


def remember_secret(value):
    if isinstance(value, str):
        trimmed = value.strip()
        if trimmed:
            with _SECRETS_LOCK:
                _SECRETS.add(trimmed)
                if value != trimmed:
                    _SECRETS.add(value)


def remember_credentials(credentials):
    if not isinstance(credentials, dict):
        return
    for provider, field in (("openrouter", "key"), ("chatgpt", "access")):
        entry = credentials.get(provider)
        if isinstance(entry, dict):
            remember_secret(entry.get(field))


def remember_claude_oauth(oauth):
    if isinstance(oauth, dict):
        remember_secret(oauth.get("accessToken"))
        remember_secret(oauth.get("refreshToken"))


def validate_token(token, message, *, secret=True):
    if secret:
        remember_secret(token)
    if BAD_TOKEN_RE.search(token):
        raise RuntimeError(message)
    return token


def scrub_error(err, limit=ERROR_LIMIT):
    msg = str(err) or type(err).__name__
    with _SECRETS_LOCK:
        secrets = sorted(_SECRETS, key=len, reverse=True)
    for secret in secrets:
        msg = msg.replace(secret, "***")
    msg = re.sub(r"[\s\x00-\x1f\x7f]+", " ", msg).strip()
    msg = BEARER_RE.sub(r"\1 ***", msg)
    if not msg:
        msg = type(err).__name__
    if len(msg) > limit:
        msg = msg[: limit - 1].rstrip() + "…"
    return msg


def cache_path():
    if sys.platform == "darwin":
        base = os.path.join(HOME, "Library", "Caches")
    else:
        base = os.path.expanduser(os.environ.get("XDG_CACHE_HOME") or os.path.join(HOME, ".cache"))
    return os.path.join(base, "pi-roam-status-bar", "usage.json")


def parse_credentials(raw):
    """Parses the JSON credential object handed over on stdin; missing or invalid input becomes {}."""
    if not raw or not raw.strip():
        return {}
    try:
        data = json.loads(raw)
    except ValueError:
        return {}
    return data if isinstance(data, dict) else {}


def read_credentials_stdin(stream=None):
    stream = sys.stdin if stream is None else stream
    try:
        return parse_credentials(stream.read())
    except OSError:
        return {}


def now_ms():
    return int(time.time() * 1000)


def iso_ms(text):
    try:
        return int(datetime.fromisoformat(text.replace("Z", "+00:00")).timestamp() * 1000)
    except (AttributeError, TypeError, ValueError):
        return None


def window(name, used, resets_at=None, group=None):
    w = {"name": name, "used": used}
    if group:
        w["group"] = group
    if resets_at is not None:
        w["resetsAt"] = resets_at
    return w


# --- Claude --------------------------------------------------------------------

CLAUDE_SERVICE = "Claude Code-credentials"
# Claude Code's own OAuth client and token endpoint (TOKEN_URL and CLIENT_ID in its binary).
CLAUDE_TOKEN_URL = "https://platform.claude.com/v1/oauth/token"
CLAUDE_CLIENT_ID = "9d1c250a-e61b-44d9-88ed-5944d1962f5e"
# Claude Code's refresh locks (proper-lockfile directories, stale after 60 s).
LOCK_STALE_MS = 60_000


def get_json(url, headers):
    with urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=15) as res:
        return json.load(res)


def post_json(url, body):
    req = urllib.request.Request(url, data=json.dumps(body).encode(), method="POST",
                                 headers={"Content-Type": "application/json", "User-Agent": "claude-code/2.0.0"})
    with urllib.request.urlopen(req, timeout=20) as res:
        return json.load(res)


def credentials_path():
    return os.path.join(HOME, ".claude/.credentials.json")


def claude_store():
    """Claude Code's whole credentials entry (the keychain on macOS, a file elsewhere)."""
    if sys.platform == "darwin":
        raw = subprocess.run(["security", "find-generic-password", "-s", CLAUDE_SERVICE, "-w"],
                             capture_output=True, text=True, timeout=10)
        if raw.returncode != 0:
            raise RuntimeError("no Claude Code credentials in the keychain")
        data = json.loads(raw.stdout)
    else:
        try:
            with open(credentials_path()) as f:
                data = json.load(f)
        except FileNotFoundError:
            raise RuntimeError("no Claude Code credentials in ~/.claude/.credentials.json") from None
    remember_claude_oauth(data.get("claudeAiOauth") if isinstance(data, dict) else None)
    return data


def save_claude_store(data):
    """Writes the entry back as Claude Code does: on macOS `security -i` with the JSON as hex
    on stdin (never on argv, where ps would show it); elsewhere an atomic 0600 file."""
    payload = json.dumps(data)
    if sys.platform == "darwin":
        account = os.environ.get("USER") or "claude-code-user"
        cmd = f'add-generic-password -U -a "{account}" -s "{CLAUDE_SERVICE}" -X "{payload.encode().hex()}"\n'
        r = subprocess.run(["security", "-i"], input=cmd, capture_output=True, text=True, timeout=10)
        if r.returncode != 0:
            raise RuntimeError(f"could not save the refreshed Claude Code token (security exit {r.returncode})")
        return
    path = credentials_path()
    fd, tmp = tempfile.mkstemp(dir=os.path.dirname(path), prefix=".credentials.")
    try:
        with os.fdopen(fd, "w") as f:
            f.write(payload)
        os.chmod(tmp, 0o600)
        os.replace(tmp, path)
    except BaseException:
        if os.path.exists(tmp):
            os.unlink(tmp)
        raise


def claude_oauth():
    oauth = claude_store()["claudeAiOauth"]
    remember_claude_oauth(oauth)
    return oauth


def take_lock(path, busy="Claude Code is refreshing its token"):
    """mkdir-locks like proper-lockfile, which Claude Code uses; a lock older than its
    stale time is a dead holder's and is taken over."""
    try:
        os.mkdir(path)
        return
    except FileExistsError:
        pass
    if now_ms() - os.stat(path).st_mtime * 1000 < LOCK_STALE_MS:
        raise RuntimeError(busy)
    os.rmdir(path)
    os.mkdir(path)


def refresh_claude():
    """Refreshes Claude Code's expired token as Claude Code would, and stores the new one
    where Claude Code reads it, so a token expired while Claude Code went unused no longer
    leaves readings stale. Holds Claude Code's own refresh locks: the refresh token rotates,
    and two refreshes racing on it could sign Claude Code out."""
    claude_dir = os.path.join(HOME, ".claude")
    locks = [os.path.join(claude_dir, ".oauth_refresh.lock"), os.path.realpath(claude_dir) + ".lock"]
    taken = []
    try:
        for lock in locks:
            take_lock(lock)
            taken.append(lock)
        store = claude_store()
        oauth = store["claudeAiOauth"]
        remember_claude_oauth(oauth)
        if oauth.get("expiresAt", 0) > now_ms():
            return oauth  # another process refreshed it meanwhile
        if not oauth.get("refreshToken"):
            raise RuntimeError("Claude Code token expired and has no refresh token")
        reply = post_json(CLAUDE_TOKEN_URL, {
            "grant_type": "refresh_token",
            "refresh_token": oauth["refreshToken"],
            "client_id": oauth.get("clientId") or CLAUDE_CLIENT_ID,
            "scope": " ".join(oauth.get("scopes") or []),
        })
        now = now_ms()
        oauth = {**oauth, "accessToken": reply["access_token"],
                 "refreshToken": reply.get("refresh_token") or oauth["refreshToken"],
                 "expiresAt": now + int(reply["expires_in"]) * 1000}
        remember_claude_oauth(oauth)
        if reply.get("refresh_token_expires_in"):
            oauth["refreshTokenExpiresAt"] = now + int(reply["refresh_token_expires_in"]) * 1000
        save_claude_store({**store, "claudeAiOauth": oauth})
        return oauth
    finally:
        for lock in reversed(taken):
            try:
                os.rmdir(lock)
            except OSError:
                pass


def claude(_credentials=None):
    oauth = claude_oauth()
    if oauth.get("expiresAt", 0) <= now_ms():
        oauth = refresh_claude()
    access = validate_token(oauth["accessToken"], "the Claude access token has characters a token cannot have")
    data = get_json("https://api.anthropic.com/api/oauth/usage", {
        "Authorization": f"Bearer {access}",
        "anthropic-beta": "oauth-2025-04-20",
        "User-Agent": "claude-code/2.0.0",
    })
    windows = []
    for key, name in (("five_hour", "5h"), ("seven_day", "7d")):
        w = data.get(key)
        if w and w.get("utilization") is not None:
            windows.append(window(name, w["utilization"] / 100, iso_ms(w.get("resets_at"))))
    if not windows:
        raise RuntimeError("usage reply had no 5h/7d windows")
    return windows


# --- Antigravity ---------------------------------------------------------------

MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
GROUP_RE = re.compile(r"^- \*\*(.+)\*\*$")
BUCKET_RE = re.compile(r"^ {2}- \*\*(.+?):\*\* (\d+)% remaining(?: \(resets (.+)\))?$")
RESET_RE = re.compile(rf"^({'|'.join(MONTHS)}) (\d{{1,2}}), (\d{{4}}), (\d{{2}}):(\d{{2}}) UTC$")
# Antigravity's windows, named like Claude's, shortest first.
WINDOW_ORDER = {"5h": 0, "7d": 1}
# Model groups omitted from Antigravity output (lowercased as Antigravity prints them).
SKIP_GROUPS = {"claude and gpt models"}


def agy_bin():
    raw = os.environ.get("AGY_ACP_BIN", "").strip()
    return os.path.expanduser(raw) if raw else os.path.join(HOME, ".local/opt/agy-acp/current/agy_acp_server.par")


def parse_agy_usage(text):
    """The Quota Limits section of agy's /usage reply.

    One block per model group, in the reply's order, each group's windows shortest first;
    SKIP_GROUPS' blocks are left out."""
    m = re.search(r"^### Quota Limits$([\s\S]*?)(?=^### |\Z)", text, re.M)
    order, by_group, group = [], {}, None
    for line in (m.group(1) if m else "").split("\n"):
        g = GROUP_RE.match(line)
        if g:
            group = g.group(1)
            if group.lower() not in SKIP_GROUPS and group not in by_group:
                order.append(group)
                by_group[group] = []
            continue
        b = BUCKET_RE.match(line)
        if b and group in by_group:
            label, pct, reset = b.groups()
            name = "7d" if re.search("weekly", label, re.I) else "5h" if re.search("five hour", label, re.I) else label
            r = RESET_RE.match(reset or "")
            resets = None
            if r:
                mon, day, year, hh, mm = r.groups()
                resets = int(datetime(int(year), MONTHS.index(mon) + 1, int(day), int(hh), int(mm),
                                      tzinfo=timezone.utc).timestamp() * 1000)
            by_group[group].append(window(name, (100 - int(pct)) / 100, resets, group))
    windows = [w for group in order
               for w in sorted(by_group[group], key=lambda w: WINDOW_ORDER.get(w["name"], 9))]
    if not windows:
        raise RuntimeError("agy /usage reply had no quota buckets")
    return windows


def roam_gemini_home():
    """Where the `antigravity` plugin of Pi Roam keeps its Google login (its core/paths.ts)."""
    data_dir = os.environ.get("PI_ROAM_ANTIGRAVITY_DATA_DIR", "").strip()
    if not data_dir:
        if sys.platform == "darwin":
            base = os.path.join(HOME, "Library", "Application Support")
        else:
            base = os.environ.get("XDG_DATA_HOME", "").strip() or os.path.join(HOME, ".local", "share")
        data_dir = os.path.join(base, "pi-roam-antigravity")
    return os.path.join(os.path.abspath(os.path.expanduser(data_dir)), "gemini")


def agy_env():
    env = dict(os.environ)
    roam_home = roam_gemini_home()
    if os.path.isfile(os.path.join(roam_home, "antigravity-acp", "acp_token.json")):
        # The keychain entry does not follow GEMINI_HOME: force the file store.
        env.update(GEMINI_HOME=roam_home, AGY_ACP_FORCE_FILE_STORAGE="1")
        return env
    if sys.platform == "darwin":
        # The server only finds credentials in the keychain when its entry exists; otherwise force
        # its file store.
        probe = subprocess.run(["security", "find-generic-password", "-s", "gemini", "-a", "antigravity-acp"],
                               capture_output=True, timeout=10)
        if probe.returncode != 0:
            env["AGY_ACP_FORCE_FILE_STORAGE"] = "1"
        return env
    if not os.path.isfile(os.path.join(HOME, ".gemini/antigravity-acp/acp_token.json")):
        raise RuntimeError("no Antigravity credentials in ~/.gemini/antigravity-acp/acp_token.json")
    env["AGY_ACP_FORCE_FILE_STORAGE"] = "1"
    return env


def kill_group(pid):
    """SIGKILL a process group; a group already gone is fine. macOS answers EPERM, not ESRCH,
    when only its zombie leader is left, which happens whenever the server exits on its own."""
    try:
        os.killpg(pid, signal.SIGKILL)
    except (ProcessLookupError, PermissionError):
        pass


def antigravity(_credentials=None):
    binary = agy_bin()
    if not os.access(binary, os.X_OK):
        raise RuntimeError("agy ACP server not installed")
    env = agy_env()
    cwd = tempfile.mkdtemp(prefix="agy-usage-")
    argv = [binary] + (["--uid="] if sys.platform == "linux" else [])
    proc = subprocess.Popen(argv, cwd=cwd, env=env, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                            stderr=subprocess.DEVNULL, text=True, bufsize=1, start_new_session=True)
    # The server starts helpers (localharness_external): kill its whole process group.
    stop = lambda: kill_group(proc.pid)  # noqa: E731
    killer = threading.Timer(AGY_TIMEOUT, stop)
    killer.start()
    ids = iter(range(1, 1000))
    chunks = []

    def send(msg):
        proc.stdin.write(json.dumps(msg) + "\n")
        proc.stdin.flush()

    def call(method, params):
        mid = next(ids)
        send({"jsonrpc": "2.0", "id": mid, "method": method, "params": params})
        for line in proc.stdout:
            try:
                msg = json.loads(line)
            except ValueError:
                continue  # the server can print non-JSON noise on stdout
            if msg.get("id") == mid and "method" not in msg:
                if "error" in msg:
                    raise RuntimeError(f"{method}: {msg['error'].get('message', msg['error'])}")
                return msg.get("result") or {}
            if msg.get("method") == "session/update":
                u = msg.get("params", {}).get("update", {})
                if u.get("sessionUpdate") == "agent_message_chunk" and u.get("content", {}).get("type") == "text":
                    chunks.append(u["content"]["text"])
            elif "id" in msg and "method" in msg:  # a request to the client: refuse it
                result = {"outcome": {"outcome": "cancelled"}} if msg["method"] == "session/request_permission" else None
                send({"jsonrpc": "2.0", "id": msg["id"], "result": result} if result else
                     {"jsonrpc": "2.0", "id": msg["id"], "error": {"code": -32601, "message": "not supported"}})
        raise RuntimeError(f"agy ACP server exited during {method}" + (" (timeout)" if not killer.is_alive() else ""))

    try:
        call("initialize", {"protocolVersion": 1, "clientCapabilities": {
            "fs": {"readTextFile": False, "writeTextFile": False}, "terminal": False}})
        session = call("session/new", {"cwd": cwd, "mcpServers": []})["sessionId"]
        call("session/prompt", {"sessionId": session, "prompt": [{"type": "text", "text": "/usage"}]})
        return parse_agy_usage("".join(chunks))
    finally:
        killer.cancel()
        stop()
        proc.wait()
        # The server writes files (skills/...) into its cwd, our own temp dir.
        shutil.rmtree(cwd, ignore_errors=True)


# --- OpenRouter ----------------------------------------------------------------


def openrouter_key(credentials=None):
    bad_key = "the OpenRouter key has characters a key cannot have"
    entry = credentials.get("openrouter") if isinstance(credentials, dict) else None
    if isinstance(entry, dict):
        val = entry.get("key")
        if isinstance(val, str) and val.strip():
            return validate_token(val, bad_key)
    raise MissingCredentials("no OpenRouter key (sign in to OpenRouter in Pi Roam)")


def money(amount):
    """Whole dollars stay whole ($500), anything else keeps cents ($0.78)."""
    return f"${amount:,.0f}" if float(amount).is_integer() else f"${amount:,.2f}"


def openrouter(credentials=None):
    """A balance, not a plan: /credits reports lifetime top-ups and lifetime spend, so a
    spent/top-ups bar would climb to 100% forever and read as an exhausted quota. The
    facts go on the note; a bar appears only for a per-key spend cap."""
    key = openrouter_key(credentials)

    def get(path):
        req = urllib.request.Request(f"https://openrouter.ai/api/v1/{path}",
                                     headers={"Authorization": f"Bearer {key}"})
        with urllib.request.urlopen(req, timeout=15) as res:
            return json.load(res).get("data") or {}

    credits = get("credits")
    info = get("key")
    total, spent = credits.get("total_credits"), credits.get("total_usage") or 0
    windows, facts = [], []
    if info.get("limit"):
        windows.append(window("key", (info.get("usage") or 0) / info["limit"]))
    if total:
        facts.append(f"{money(max(0, total - spent))} left")
    if info.get("usage_monthly") is not None:
        facts.append(f"{money(info['usage_monthly'])} this month")
    if not facts and not windows:
        raise RuntimeError("OpenRouter reported no credits, no key limit and no spend")
    return {"windows": windows, "note": " · ".join(facts) if facts else None}


# --- ChatGPT (Codex OAuth) -----------------------------------------------------

CODEX_USAGE_URL = "https://chatgpt.com/backend-api/wham/usage"
CODEX_JWT_CLAIM = "https://api.openai.com/auth"


def codex_credential(credentials=None):
    """The ChatGPT credential handed over on stdin (`{"chatgpt": {"access": ..., "accountId"?: ...}}`)."""
    entry = credentials.get("chatgpt") if isinstance(credentials, dict) else None
    if isinstance(entry, dict):
        access = entry.get("access")
        if isinstance(access, str) and access.strip():
            validate_token(access, "the ChatGPT access token has characters a token cannot have")
            return entry
    raise MissingCredentials("no ChatGPT credentials (sign in to ChatGPT in Pi Roam)")


def codex_account_id(access):
    """The chatgpt_account_id claim of the access token (what the header needs)."""
    try:
        payload = access.split(".")[1]
        payload += "=" * (-len(payload) % 4)
        claim = json.loads(base64.urlsafe_b64decode(payload)).get(CODEX_JWT_CLAIM) or {}
    except (IndexError, ValueError, AttributeError):
        return None
    return claim.get("chatgpt_account_id") or None


def codex_windows(data):
    """The wham/usage reply's 5h and weekly windows, as windows() spaced."""
    limit = data.get("rate_limit") or {}
    windows = []
    for key in ("primary_window", "secondary_window"):
        w = limit.get(key)
        if not w or w.get("used_percent") is None:
            continue
        seconds = w.get("limit_window_seconds") or 0
        if seconds >= 86400 and seconds % 86400 == 0:
            name = f"{seconds // 86400}d"
        elif seconds and seconds % 3600 == 0:
            name = f"{seconds // 3600}h"
        else:
            name = key.split("_")[0]
        reset = w.get("reset_at")
        windows.append(window(name, w["used_percent"] / 100, int(reset) * 1000 if reset else None))
    if not windows:
        raise RuntimeError("ChatGPT usage reply had no 5h/weekly windows")
    return windows


def codex(credentials=None):
    entry = codex_credential(credentials)
    access = entry["access"]
    raw_account = entry.get("accountId")
    account = raw_account if isinstance(raw_account, str) and raw_account.strip() else codex_account_id(access)
    if not account:
        raise RuntimeError("ChatGPT credential has no accountId")
    validate_token(account, "the ChatGPT accountId has characters a header cannot have", secret=False)
    return codex_windows(get_json(CODEX_USAGE_URL, {
        "Authorization": f"Bearer {access}",
        "chatgpt-account-id": account,
        "User-Agent": "codex-cli/0.45.0",
        "Accept": "application/json",
    }))


# --- cache and output ----------------------------------------------------------

PROVIDERS = {"claude": claude, "chatgpt": codex, "antigravity": antigravity, "openrouter": openrouter}


def missing_credentials(credentials):
    """Providers whose stdin credentials are absent for this run, mapped to their sign-in error."""
    missing = {}
    for name, check in (("openrouter", openrouter_key), ("chatgpt", codex_credential)):
        try:
            check(credentials)
        except MissingCredentials as e:
            missing[name] = scrub_error(e)
        except RuntimeError:
            pass
    return missing


def fetch(credentials=None):
    creds = credentials or {}
    remember_credentials(creds)

    def one(fn):
        try:
            result = fn(creds)
            if isinstance(result, list):
                result = {"windows": result}
            payload = {"at": now_ms(), "windows": result.get("windows") or []}
            if result.get("note"):
                payload["note"] = result["note"]
            return payload
        except Exception as e:  # noqa: BLE001 - one provider's failure is data, not a crash
            return {"error": scrub_error(e)}

    with ThreadPoolExecutor(len(PROVIDERS)) as pool:
        results = dict(zip(PROVIDERS, pool.map(one, PROVIDERS.values())))
    return {"at": now_ms(), "providers": results}


def read_cache():
    try:
        with open(cache_path()) as f:
            return json.load(f)
    except (OSError, ValueError):
        return None


def write_cache(data):
    path = cache_path()
    os.makedirs(os.path.dirname(path), exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=os.path.dirname(path), prefix=".usage.")
    try:
        with os.fdopen(fd, "w") as f:
            json.dump(data, f, indent=2)
        os.chmod(tmp, 0o600)
        os.replace(tmp, path)
    except BaseException:
        if os.path.exists(tmp):
            os.unlink(tmp)
        raise


def shown(data, now=None):
    """What to show: the cached fetch, with windows past their reset shown as reset
    (used 0, marked estimated, without resetsAt) rather than a stale high number."""
    now = now_ms() if now is None else now
    providers = {}
    for name, p in data["providers"].items():
        if "windows" in p:
            ws = []
            for w in p["windows"]:
                if w.get("resetsAt") is not None and w["resetsAt"] <= now:
                    w = {k: v for k, v in w.items() if k != "resetsAt"}
                    w.update(used=0, estimated=True)
                ws.append(w)
            p = {**p, "windows": ws}
        providers[name] = p
    return {**data, "providers": providers}


def duration(ms):
    m = max(0, round(ms / 60000))
    d, h = m // 1440, m % 1440 // 60
    return f"{d}d{h}h" if d else f"{h}h{m % 60:02d}m" if h else f"{m}m"


def text(data):
    now, lines = now_ms(), []
    for name, p in data["providers"].items():
        if "windows" not in p:
            lines.append(f"{name}: unavailable — {p['error']}")
            continue
        parts = []
        for w in p["windows"]:
            label = f"{w['group']} {w['name']}" if w.get("group") else w["name"]
            reset = f" (resets in {duration(w['resetsAt'] - now)})" if w.get("resetsAt", 0) > now else ""
            if w.get("estimated"):
                parts.append(f"{label} ~0% (reset)")
                continue
            parts.append(f"{label} {round(w['used'] * 100)}%{reset}")
        stale = f" [stale {duration(now - p['at'])}: {p['error']}]" if "error" in p else ""
        note = f" ({p['note']})" if p.get("note") else ""
        stated = f"{', '.join(parts)}{note}" if parts else (p.get("note") or "no windows")
        lines.append(f"{name}: {stated}{stale}")
    return "\n".join(lines)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--max-age", type=int, default=300, help="seconds a cached result stays fresh (default 300)")
    ap.add_argument("--text", action="store_true", help="human-readable output")
    ap.add_argument(
        "--credentials-stdin",
        action="store_true",
        help="read a JSON credentials object from stdin (also read when stdin is piped)",
    )
    args = ap.parse_args()
    credentials = read_credentials_stdin() if (args.credentials_stdin or not sys.stdin.isatty()) else {}
    missing = missing_credentials(credentials)
    data = read_cache()
    if not data or not isinstance(data.get("providers"), dict) or now_ms() - data.get("at", 0) > args.max_age * 1000:
        fresh = fetch(credentials)
        # Keep the last good snapshot of a provider that failed transiently, marked with the error.
        # Providers missing credentials for this run never carry an old snapshot over.
        for name, p in fresh["providers"].items():
            old = (data or {}).get("providers", {}).get(name, {})
            if "error" in p and "windows" in old and name not in missing:
                fresh["providers"][name] = {**old, "error": p["error"]}
        data = fresh
        write_cache(data)
    elif missing:
        providers = dict(data["providers"])
        for name, err in missing.items():
            providers[name] = {"error": err}
        data = {**data, "providers": providers}
    data = shown(data)
    print(text(data) if args.text else json.dumps(data))


if __name__ == "__main__":
    sys.exit(main())
