import base64
import importlib.util
import io
import json
import os
import sys
import tempfile
import unittest
import urllib.error
from unittest import mock

USAGE_PATH = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "usage.py"))
_SPEC = importlib.util.spec_from_file_location("status_bar_usage", USAGE_PATH)
assert _SPEC is not None and _SPEC.loader is not None
usage = importlib.util.module_from_spec(_SPEC)
_SPEC.loader.exec_module(usage)


def fake_jwt(payload):
    body = base64.urlsafe_b64encode(json.dumps(payload).encode()).decode().rstrip("=")
    return f"eyJhbGciOiJub25lIn0.{body}.sig"


class StdinCredentialsTests(unittest.TestCase):
    def test_parses_valid_json_object_and_treats_missing_or_garbage_as_empty(self):
        self.assertEqual(
            usage.parse_credentials('{"openrouter":{"key":"sk-or-1"},"chatgpt":{"access":"tok"}}'),
            {"openrouter": {"key": "sk-or-1"}, "chatgpt": {"access": "tok"}},
        )
        for raw in ("", "   \n\t ", "{not valid json", '["list"]', '"string"', "123", "null"):
            with self.subTest(raw=raw):
                self.assertEqual(usage.parse_credentials(raw), {})

    def test_reads_credentials_from_stream(self):
        stream = io.StringIO('{"openrouter":{"key":"sk-or-2"}}')
        self.assertEqual(usage.read_credentials_stdin(stream), {"openrouter": {"key": "sk-or-2"}})
        self.assertEqual(usage.read_credentials_stdin(io.StringIO("{broken")), {})

    def test_main_passes_stdin_credentials_with_flag_and_on_piped_stdin(self):
        captured = []

        def fake_fetch(creds=None):
            captured.append(creds)
            return {"at": 1_000, "providers": {"openrouter": {"error": "none"}}}

        for argv, payload, expected in (
            (["usage.py", "--max-age", "0", "--credentials-stdin"], '{"openrouter":{"key":"sk-or-a"}}', {"openrouter": {"key": "sk-or-a"}}),
            (["usage.py", "--max-age", "0"], '{"chatgpt":{"access":"tok-b"}}', {"chatgpt": {"access": "tok-b"}}),
            (["usage.py", "--max-age", "0", "--credentials-stdin"], "{bad json", {}),
        ):
            with self.subTest(argv=argv, payload=payload):
                captured.clear()
                fake_in = io.StringIO(payload)
                fake_in.isatty = lambda: False
                with (
                    mock.patch.object(sys, "argv", argv),
                    mock.patch.object(sys, "stdin", fake_in),
                    mock.patch.object(usage, "read_cache", return_value=None),
                    mock.patch.object(usage, "write_cache"),
                    mock.patch.object(usage, "fetch", side_effect=fake_fetch),
                    mock.patch("sys.stdout", new_callable=io.StringIO),
                ):
                    usage.main()
                self.assertEqual(captured, [expected])


class OpenRouterCredentialTests(unittest.TestCase):
    def test_uses_key_from_credentials_and_errors_clearly_when_missing(self):
        self.assertEqual(usage.openrouter_key({"openrouter": {"key": "sk-or-valid"}}), "sk-or-valid")
        for missing in (None, {}, {"openrouter": {}}, {"openrouter": {"key": "   "}}, {"openrouter": "bad"}):
            with self.subTest(missing=missing):
                with self.assertRaisesRegex(usage.MissingCredentials, r"^no OpenRouter key \(sign in to OpenRouter in Pi Roam\)$"):
                    usage.openrouter_key(missing)

    def test_ignores_environment_openrouter_api_key(self):
        with mock.patch.dict(os.environ, {"OPENROUTER_API_KEY": "sk-or-from-env"}, clear=False):
            with self.assertRaisesRegex(RuntimeError, "sign in to OpenRouter in Pi Roam"):
                usage.openrouter_key({})


class CodexCredentialTests(unittest.TestCase):
    def test_uses_access_from_credentials_and_errors_clearly_when_missing(self):
        self.assertEqual(
            usage.codex_credential({"chatgpt": {"access": "cg-tok", "accountId": "acct-1"}}),
            {"access": "cg-tok", "accountId": "acct-1"},
        )
        for missing in (None, {}, {"chatgpt": {}}, {"chatgpt": {"access": "  "}}, {"chatgpt": "bad"}):
            with self.subTest(missing=missing):
                with self.assertRaisesRegex(usage.MissingCredentials, r"^no ChatGPT credentials \(sign in to ChatGPT in Pi Roam\)$"):
                    usage.codex_credential(missing)

    def test_codex_uses_explicit_account_id_or_jwt_claim(self):
        jwt = fake_jwt({usage.CODEX_JWT_CLAIM: {"chatgpt_account_id": "acct-from-jwt"}})
        reply = {"rate_limit": {"primary_window": {"used_percent": 25, "limit_window_seconds": 18000, "reset_at": 100}}}

        with mock.patch.object(usage, "get_json", return_value=reply) as get_json:
            windows = usage.codex({"chatgpt": {"access": jwt}})
        self.assertEqual(windows, [{"name": "5h", "used": 0.25, "resetsAt": 100_000}])
        headers = get_json.call_args.args[1]
        self.assertEqual(headers["Authorization"], f"Bearer {jwt}")
        self.assertEqual(headers["chatgpt-account-id"], "acct-from-jwt")

        with mock.patch.object(usage, "get_json", return_value=reply) as get_json:
            usage.codex({"chatgpt": {"access": "opaque-token", "accountId": "acct-explicit"}})
        self.assertEqual(get_json.call_args.args[1]["chatgpt-account-id"], "acct-explicit")

        with self.assertRaisesRegex(RuntimeError, "no accountId"):
            usage.codex({"chatgpt": {"access": "not-a-jwt"}})


class TokenValidationAndScrubbingTests(unittest.TestCase):
    def test_openrouter_rejects_whitespace_and_control_chars(self):
        for bad in ("sk-or-123\nX-Injected: 1", "sk-or-123 abc", "sk-or-123\r", "sk-or-123\x01", "sk-or-123\x00null"):
            with self.subTest(bad=bad):
                with self.assertRaisesRegex(RuntimeError, "characters a key cannot have") as ctx:
                    usage.openrouter_key({"openrouter": {"key": bad}})
                self.assertNotIn("sk-or-123", str(ctx.exception))

    def test_chatgpt_rejects_whitespace_in_access_token_and_account_id(self):
        with self.assertRaisesRegex(RuntimeError, "characters a token cannot have") as ctx:
            usage.codex_credential({"chatgpt": {"access": "secret-token\nInjected: yes"}})
        self.assertNotIn("secret-token", str(ctx.exception))

        with self.assertRaisesRegex(RuntimeError, "characters a header cannot have") as ctx:
            usage.codex({"chatgpt": {"access": "valid-token", "accountId": "acct\r\nInjected: yes"}})
        self.assertNotIn("acct", str(ctx.exception))

    def test_scrub_error_collapses_whitespace_and_truncates(self):
        raw = RuntimeError("first line\n\tsecond\x00line   " + "a" * 200)
        scrubbed = usage.scrub_error(raw)
        self.assertNotIn("\n", scrubbed)
        self.assertNotIn("\t", scrubbed)
        self.assertNotIn("\x00", scrubbed)
        self.assertLessEqual(len(scrubbed), 160)
        self.assertTrue(scrubbed.startswith("first line second line "))
        self.assertTrue(scrubbed.endswith("…"))

    def test_fetch_scrubs_provider_errors(self):
        def boom(_credentials=None):
            raise RuntimeError("boom\n\t" + "x" * 200)

        with mock.patch.dict(usage.PROVIDERS, {"only": boom}, clear=True):
            result = usage.fetch({})
        err = result["providers"]["only"]["error"]
        self.assertNotIn("\n", err)
        self.assertNotIn("\t", err)
        self.assertLessEqual(len(err), 160)
        self.assertTrue(err.startswith("boom "))
        self.assertTrue(err.endswith("…"))


class ShownTests(unittest.TestCase):
    def test_resets_past_windows_and_keeps_future_windows(self):
        now = 1_000_000
        snapshot = {
            "at": 900_000,
            "providers": {
                "claude": {
                    "at": 900_000,
                    "windows": [
                        {"name": "5h", "used": 0.82, "resetsAt": 999_000},
                        {"name": "7d", "used": 0.45, "resetsAt": 2_000_000},
                    ],
                },
                "antigravity": {
                    "at": 900_000,
                    "windows": [
                        {"name": "5h", "group": "Gemini Models", "used": 0.5, "resetsAt": 1_000_000},
                    ],
                },
                "openrouter": {"error": "offline"},
            },
        }
        result = usage.shown(snapshot, now=now)
        self.assertEqual(
            result["providers"]["claude"]["windows"],
            [
                {"name": "5h", "used": 0, "estimated": True},
                {"name": "7d", "used": 0.45, "resetsAt": 2_000_000},
            ],
        )
        self.assertEqual(
            result["providers"]["antigravity"]["windows"],
            [{"name": "5h", "group": "Gemini Models", "used": 0, "estimated": True}],
        )
        self.assertEqual(result["providers"]["openrouter"], {"error": "offline"})


class ParseAgyUsageTests(unittest.TestCase):
    def test_parses_groups_orders_windows_skips_excluded_group(self):
        sample = "\n".join([
            "### Account",
            "Plan: Pro",
            "",
            "### Quota Limits",
            "- **Gemini Models**",
            "  - **Weekly Limit:** 70% remaining (resets Jan 5, 2027, 00:00 UTC)",
            "  - **Five Hour Limit:** 85% remaining (resets Dec 30, 2026, 20:00 UTC)",
            "- **Claude and GPT Models**",
            "  - **Five Hour Limit:** 50% remaining (resets Dec 30, 2026, 20:00 UTC)",
            "- **Other Models**",
            "  - **Custom Bucket:** 40% remaining",
            "",
            "### Footer",
            "Done",
        ])
        windows = usage.parse_agy_usage(sample)
        self.assertEqual(
            windows,
            [
                {"name": "5h", "used": 0.15, "group": "Gemini Models", "resetsAt": 1798660800000},
                {"name": "7d", "used": 0.30, "group": "Gemini Models", "resetsAt": 1799107200000},
                {"name": "Custom Bucket", "used": 0.60, "group": "Other Models"},
            ],
        )

    def test_raises_when_no_quota_buckets(self):
        with self.assertRaisesRegex(RuntimeError, "no quota buckets"):
            usage.parse_agy_usage("### Account\nNothing here\n")


class AgyEnvTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.home = tmp.name
        env = {k: v for k, v in os.environ.items()
               if k not in ("PI_ROAM_ANTIGRAVITY_DATA_DIR", "XDG_DATA_HOME", "GEMINI_HOME", "AGY_ACP_FORCE_FILE_STORAGE")}
        for patch in (mock.patch.object(usage, "HOME", self.home), mock.patch.dict(os.environ, env, clear=True)):
            patch.start()
            self.addCleanup(patch.stop)

    def sign_in(self, data_dir):
        folder = os.path.join(data_dir, "gemini", "antigravity-acp")
        os.makedirs(folder)
        with open(os.path.join(folder, "acp_token.json"), "w") as f:
            f.write("{}")

    def test_uses_the_roam_plugins_login_without_asking_the_keychain(self):
        for platform, xdg, folder in (
            ("darwin", None, "Library/Application Support/pi-roam-antigravity"),
            ("linux", None, ".local/share/pi-roam-antigravity"),
            ("linux", "xdg", "xdg/pi-roam-antigravity"),
        ):
            with self.subTest(platform=platform, xdg=xdg):
                data_dir = os.path.join(self.home, folder)
                self.sign_in(data_dir)
                extra = {"XDG_DATA_HOME": os.path.join(self.home, xdg)} if xdg else {}
                with (
                    mock.patch.object(sys, "platform", platform),
                    mock.patch.dict(os.environ, extra),
                    mock.patch.object(usage.subprocess, "run", side_effect=AssertionError("keychain asked")),
                ):
                    env = usage.agy_env()
                self.assertEqual(env["GEMINI_HOME"], os.path.join(data_dir, "gemini"))
                self.assertEqual(env["AGY_ACP_FORCE_FILE_STORAGE"], "1")

    def test_follows_the_plugins_data_dir_override(self):
        self.sign_in(os.path.join(self.home, "elsewhere"))
        with (
            mock.patch.object(sys, "platform", "darwin"),
            mock.patch.dict(os.environ, {"PI_ROAM_ANTIGRAVITY_DATA_DIR": os.path.join(self.home, "elsewhere")}),
        ):
            self.assertEqual(usage.agy_env()["GEMINI_HOME"], os.path.join(self.home, "elsewhere", "gemini"))

    def test_without_a_roam_login_keeps_the_servers_own_login(self):
        for code, forced in ((0, None), (44, "1")):
            with (
                self.subTest(code=code),
                mock.patch.object(sys, "platform", "darwin"),
                mock.patch.object(usage.subprocess, "run", return_value=mock.Mock(returncode=code)),
            ):
                env = usage.agy_env()
                self.assertNotIn("GEMINI_HOME", env)
                self.assertEqual(env.get("AGY_ACP_FORCE_FILE_STORAGE"), forced)


class MissingCredentialsCacheTests(unittest.TestCase):
    def _sample_cache(self, at):
        return {
            "at": at,
            "providers": {
                "claude": {"at": at, "windows": [{"name": "5h", "used": 0.2, "resetsAt": at + 3_600_000}]},
                "antigravity": {"at": at, "windows": [{"name": "5h", "group": "Gemini", "used": 0.1}]},
                "openrouter": {
                    "at": at,
                    "windows": [{"name": "key", "used": 0.4}],
                    "note": "$12 left · $3 this month",
                },
                "chatgpt": {"at": at, "windows": [{"name": "5h", "used": 0.3, "resetsAt": at + 3_600_000}]},
            },
        }

    def test_fresh_cache_replaces_providers_missing_credentials_with_sign_in_errors(self):
        now = 1_000_000_000
        cached = self._sample_cache(now - 10_000)
        fake_in = io.StringIO("{}")
        fake_in.isatty = lambda: False
        stdout = io.StringIO()

        with (
            mock.patch.object(sys, "argv", ["usage.py", "--max-age", "300", "--credentials-stdin"]),
            mock.patch.object(sys, "stdin", fake_in),
            mock.patch.object(usage, "now_ms", return_value=now),
            mock.patch.object(usage, "read_cache", return_value=cached),
            mock.patch.object(usage, "fetch") as fetch_mock,
            mock.patch.object(usage, "write_cache") as write_mock,
            mock.patch("sys.stdout", stdout),
        ):
            usage.main()

        fetch_mock.assert_not_called()
        write_mock.assert_not_called()
        out = json.loads(stdout.getvalue())
        self.assertEqual(out["providers"]["claude"], cached["providers"]["claude"])
        self.assertEqual(out["providers"]["antigravity"], cached["providers"]["antigravity"])
        self.assertEqual(
            out["providers"]["openrouter"],
            {"error": "no OpenRouter key (sign in to OpenRouter in Pi Roam)"},
        )
        self.assertEqual(
            out["providers"]["chatgpt"],
            {"error": "no ChatGPT credentials (sign in to ChatGPT in Pi Roam)"},
        )

    def test_fresh_cache_keeps_signed_in_provider_and_drops_only_missing_one(self):
        now = 1_000_000_000
        cached = self._sample_cache(now - 10_000)
        fake_in = io.StringIO('{"openrouter":{"key":"sk-or-signed-in"}}')
        fake_in.isatty = lambda: False
        stdout = io.StringIO()

        with (
            mock.patch.object(usage, "_SECRETS", set()),
            mock.patch.object(sys, "argv", ["usage.py", "--max-age", "300", "--credentials-stdin"]),
            mock.patch.object(sys, "stdin", fake_in),
            mock.patch.object(usage, "now_ms", return_value=now),
            mock.patch.object(usage, "read_cache", return_value=cached),
            mock.patch.object(usage, "fetch") as fetch_mock,
            mock.patch("sys.stdout", stdout),
        ):
            usage.main()

        fetch_mock.assert_not_called()
        out = json.loads(stdout.getvalue())
        self.assertEqual(out["providers"]["openrouter"], cached["providers"]["openrouter"])
        self.assertEqual(
            out["providers"]["chatgpt"],
            {"error": "no ChatGPT credentials (sign in to ChatGPT in Pi Roam)"},
        )

    def test_stale_cache_does_not_carry_over_missing_credentials_but_keeps_transient_failures(self):
        now = 1_000_000_000
        cached = self._sample_cache(now - 600_000)
        fake_in = io.StringIO("{}")
        fake_in.isatty = lambda: False
        stdout = io.StringIO()
        written = []

        def transient_claude(_creds=None):
            raise RuntimeError("HTTP Error 503: Service Unavailable")

        def healthy_agy(_creds=None):
            return [{"name": "5h", "group": "Gemini", "used": 0.2}]

        providers = {
            "claude": transient_claude,
            "antigravity": healthy_agy,
            "openrouter": usage.openrouter,
            "chatgpt": usage.codex,
        }
        with (
            mock.patch.dict(usage.PROVIDERS, providers, clear=True),
            mock.patch.object(sys, "argv", ["usage.py", "--max-age", "300", "--credentials-stdin"]),
            mock.patch.object(sys, "stdin", fake_in),
            mock.patch.object(usage, "now_ms", return_value=now),
            mock.patch.object(usage, "read_cache", return_value=cached),
            mock.patch.object(usage, "write_cache", side_effect=written.append),
            mock.patch("sys.stdout", stdout),
        ):
            usage.main()

        out = json.loads(stdout.getvalue())
        self.assertEqual(len(written), 1)
        self.assertEqual(
            out["providers"]["openrouter"],
            {"error": "no OpenRouter key (sign in to OpenRouter in Pi Roam)"},
        )
        self.assertEqual(
            out["providers"]["chatgpt"],
            {"error": "no ChatGPT credentials (sign in to ChatGPT in Pi Roam)"},
        )
        self.assertEqual(written[0]["providers"]["openrouter"], out["providers"]["openrouter"])
        self.assertEqual(written[0]["providers"]["chatgpt"], out["providers"]["chatgpt"])
        # Transient error still carries over the previous snapshot.
        self.assertEqual(
            out["providers"]["claude"],
            {**cached["providers"]["claude"], "error": "HTTP Error 503: Service Unavailable"},
        )

    def test_stale_cache_keeps_snapshot_when_signed_in_provider_fails_transiently(self):
        now = 1_000_000_000
        cached = self._sample_cache(now - 600_000)
        fake_in = io.StringIO('{"openrouter":{"key":"sk-or-transient-key"},"chatgpt":{"access":"cg-transient-tok","accountId":"acct-1"}}')
        fake_in.isatty = lambda: False
        stdout = io.StringIO()

        def fail_http(*_args, **_kwargs):
            raise urllib.error.HTTPError("https://example.test", 502, "Bad Gateway", None, None)

        providers = {
            "claude": lambda _c=None: [{"name": "5h", "used": 0.1}],
            "antigravity": lambda _c=None: [{"name": "5h", "group": "Gemini", "used": 0.1}],
            "openrouter": usage.openrouter,
            "chatgpt": usage.codex,
        }
        with (
            mock.patch.object(usage, "_SECRETS", set()),
            mock.patch.dict(usage.PROVIDERS, providers, clear=True),
            mock.patch.object(usage.urllib.request, "urlopen", side_effect=fail_http),
            mock.patch.object(sys, "argv", ["usage.py", "--max-age", "300", "--credentials-stdin"]),
            mock.patch.object(sys, "stdin", fake_in),
            mock.patch.object(usage, "now_ms", return_value=now),
            mock.patch.object(usage, "read_cache", return_value=cached),
            mock.patch.object(usage, "write_cache"),
            mock.patch("sys.stdout", stdout),
        ):
            usage.main()

        out = json.loads(stdout.getvalue())
        self.assertEqual(out["providers"]["openrouter"]["windows"], cached["providers"]["openrouter"]["windows"])
        self.assertEqual(out["providers"]["openrouter"]["note"], cached["providers"]["openrouter"]["note"])
        self.assertIn("502", out["providers"]["openrouter"]["error"])
        self.assertEqual(out["providers"]["chatgpt"]["windows"], cached["providers"]["chatgpt"]["windows"])
        self.assertIn("502", out["providers"]["chatgpt"]["error"])


class SecretRedactionTests(unittest.TestCase):
    def test_http_error_echoing_tokens_is_redacted_in_error_cache_and_text_output(self):
        or_key = "sk-or-v1-supersecret-openrouter-key-987654"
        cg_token = fake_jwt({usage.CODEX_JWT_CLAIM: {"chatgpt_account_id": "acct-redact"}}) + "-secretpart"
        claude_access = "sk-ant-oat01-claude-access-secret-123456"
        claude_refresh = "sk-ant-ort01-claude-refresh-secret-654321"

        def fake_urlopen(req, timeout=15):
            auth = req.get_header("Authorization") or ""
            extra = f" refresh={claude_refresh}" if "anthropic.com" in req.full_url else ""
            raise urllib.error.HTTPError(
                req.full_url,
                401,
                f"Unauthorized for {auth}{extra}",
                None,
                None,
            )

        with tempfile.TemporaryDirectory() as tmp:
            cache_file = os.path.join(tmp, "usage.json")
            creds_payload = json.dumps({"openrouter": {"key": or_key}, "chatgpt": {"access": cg_token}})
            fake_claude_store = {
                "claudeAiOauth": {
                    "accessToken": claude_access,
                    "refreshToken": claude_refresh,
                    "expiresAt": 9_999_999_999_999,
                }
            }
            fake_in = io.StringIO(creds_payload)
            fake_in.isatty = lambda: False
            text_out = io.StringIO()

            with (
                mock.patch.object(usage, "_SECRETS", set()),
                mock.patch.object(usage, "cache_path", return_value=cache_file),
                mock.patch.object(usage, "claude_store", return_value=fake_claude_store),
                mock.patch.dict(
                    usage.PROVIDERS,
                    {
                        "claude": usage.claude,
                        "openrouter": usage.openrouter,
                        "chatgpt": usage.codex,
                        "antigravity": lambda _c=None: [{"name": "5h", "group": "Gemini", "used": 0.1}],
                    },
                    clear=True,
                ),
                mock.patch.object(usage.urllib.request, "urlopen", side_effect=fake_urlopen),
                mock.patch.object(sys, "argv", ["usage.py", "--max-age", "0", "--text", "--credentials-stdin"]),
                mock.patch.object(sys, "stdin", fake_in),
                mock.patch("sys.stdout", text_out),
            ):
                usage.main()

            with open(cache_file) as f:
                cache_raw = f.read()
            cache_data = json.loads(cache_raw)
            rendered = text_out.getvalue()

            for provider in ("claude", "openrouter", "chatgpt"):
                self.assertIn("***", cache_data["providers"][provider]["error"])
            for secret in (or_key, cg_token, claude_access, claude_refresh):
                self.assertNotIn(secret, cache_raw)
                self.assertNotIn(secret, rendered)

    def test_redacts_longest_secret_first_before_truncation_and_generic_bearer(self):
        with mock.patch.object(usage, "_SECRETS", set()):
            usage.remember_secret("sk-or-short")
            usage.remember_secret("sk-or-short-and-much-longer-secret")

            # Longest-first avoids leaving a suffix fragment behind.
            self.assertEqual(
                usage.scrub_error(RuntimeError("bad key sk-or-short-and-much-longer-secret")),
                "bad key ***",
            )

            # Redaction happens before truncation so a tail secret cannot leak its prefix.
            padded = "x" * 155 + "sk-or-short-and-much-longer-secret"
            scrubbed = usage.scrub_error(RuntimeError(padded))
            self.assertNotIn("sk-or", scrubbed)
            self.assertLessEqual(len(scrubbed), 160)

            # Belt-and-braces generic Bearer redaction for unseen tokens.
            self.assertEqual(
                usage.scrub_error(RuntimeError("rejected Bearer unseen-token-abc.123 in header")),
                "rejected Bearer *** in header",
            )


class CachePathTests(unittest.TestCase):
    def test_uses_library_caches_on_darwin_and_xdg_elsewhere(self):
        with mock.patch.object(usage, "HOME", "/fake/home"):
            with mock.patch.object(sys, "platform", "darwin"):
                self.assertEqual(usage.cache_path(), "/fake/home/Library/Caches/pi-roam-status-bar/usage.json")
            with mock.patch.object(sys, "platform", "linux"):
                with mock.patch.dict(os.environ, {"XDG_CACHE_HOME": "/tmp/xdg-cache"}, clear=False):
                    self.assertEqual(usage.cache_path(), "/tmp/xdg-cache/pi-roam-status-bar/usage.json")
                with mock.patch.dict(os.environ, {"XDG_CACHE_HOME": ""}, clear=False):
                    self.assertEqual(usage.cache_path(), "/fake/home/.cache/pi-roam-status-bar/usage.json")


if __name__ == "__main__":
    unittest.main()
