# Status bar

A footer under the coding app's centre, after the one of Herdr's Pilot, and a Settings button under its sidebar.

- Under the sessions, as wide as the sidebar and hidden with it: Pi's Settings, which `layout`'s sidebar has no
  button for.
- Left: this machine's CPU. Click it for CPU, memory and load of every machine the config names
  (`~/.config/pi/status-bar.json`: `{ "machines": ["local", "box-a"] }`): `local` is the one Pi Roam runs on, the others
  are SSH aliases of its user's `~/.ssh/config`, reached without a password prompt. The hosts stay on each machine, never
  in this repository; without the file the footer shows this machine alone.
- Right: how much of each plan is used (five hours / week), or the credit left. Click it for every window and its reset.
  The numbers come from the bundled `usage.py`, which asks the providers again at most every 5 minutes and caches the
  result in `~/Library/Caches/pi-roam-status-bar/usage.json` on macOS
  (`${XDG_CACHE_HOME:-~/.cache}/pi-roam-status-bar/usage.json` elsewhere). OpenRouter and ChatGPT credentials come
  directly from Pi Roam's own signed-in providers on this Pi (handed to `usage.py` on stdin, never via config files or
  environment variables); Claude uses Claude Code's keychain (`~/.claude/.credentials.json` on Linux) and Antigravity
  uses the agy ACP binary (`$AGY_ACP_BIN`, defaulting to `~/.local/opt/agy-acp/current/agy_acp_server.par`), with the
  Google login of the `antigravity` plugin when there is one, else the server's own (keychain or `~/.gemini`).
  `~/.config/pi/status-bar.json` holds the machines and nothing else.
- Needs `python3` (standard library only). macOS brings the keychain and `security` for Claude Code's login; on Linux
  the script reads `~/.claude/.credentials.json`.

Only an owner sees it, and the page asks only while it is in view. Hidden on narrow screens.

Works with or without the `layout` plugin, whose colours it takes when on. Pi Roam has no official place for a footer:
this one makes room at the foot of the coding app (see `status-bar.module.css`), so check it after every Pi
Roam update.

After any edit: `npm run format && npm run check && npm test && pi-roam plugin check . && pi-roam apply`.
