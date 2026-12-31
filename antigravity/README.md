# Antigravity

A model provider for Pi Roam over Google's Antigravity ACP server (`agy-acp-server`): sign in with a Google account or a
Gemini API key, and its models are in Pi's model list. Not a Google product: what an account may use, and on which terms,
is between it and Google.

This plugin is a port of `pi-antigravity-acp-provider` (a fork of `zacbemis/pi-antigravity-acp-provider`).

- **Runtime**: the first check downloads Google's server from `dl.google.com` (about 100 MB, more once unpacked) into
  `~/.local/opt/agy-acp`, unless `AGY_ACP_BIN` names one. Only releases in the list bundled in this repository
  (`runtime-manifest.json`) are installed, and only when size and SHA-256 match; no list is fetched. The official ACP
  registry is asked only by "Check runtime", to tell whether a newer release exists: that one is shown as out, and
  installs only once a plugin update adds it to the list. Every other check only reads the saved answer. An unreachable
  registry fails no install, update or check: "Check runtime" does not wait for the registry and shows a pending
  release when the answer arrives. Approved updates install by themselves in the background; the settings show the version, with buttons
  to check and to update.
- **Sign-in**: only an owner of the Pi can sign in.
  - Google: the page shows a link. On the machine's own browser it comes back by itself; from another browser (or under
    "Doesn't work?") paste the `127.0.0.1` address the browser ends on (that page may fail to load; the address is what
    counts).
  - Gemini API key: checked with a one-word request to the server, then kept in `pi.secrets`. Without a stored sign-in, a
    request uses `GEMINI_API_KEY` from the shell environment.
- **Models**: asked from the server and kept for 24 hours; "Refresh" asks at once. The effort variants of a model are one
  entry with thinking levels. A listed model may still need a plan the account does not have.
- **Requests**: each session's worker talks to the server over ACP, in the session's folder, with text and images. Pi's
  tools reach the model through an authenticated MCP server on loopback; a call waits there while Pi runs the tool, and
  the same Antigravity turn goes on with the result.
- **Settings**: the context window (450,000 tokens by default, below the point where Antigravity compacts by itself) and
  the shared process (on: up to four conversations of a worker on one server process; a worker already running keeps the
  choice it started with).
- **Usage**: what is left of each quota and when it resets, from the server's `/usage`; asked on "Refresh usage", kept for
  a minute.

## Know before using it

- **Antigravity's own tools run without asking** (`permissions: yolo`, fixed): the server is a whole agent with the rights
  of the user Pi Roam runs as, and its native commands and edits do not pass through Pi's permissions. Only the tools
  bridged from Pi do.
- The Google token is not in `pi.secrets`: the server keeps it in the plugin's data folder
  (`~/Library/Application Support/pi-roam-antigravity` on macOS, `${XDG_DATA_HOME:-~/.local/share}/pi-roam-antigravity`
  elsewhere, or `PI_ROAM_ANTIGRAVITY_DATA_DIR`). Pi holds only a marker. Removing the last Google-signed-in provider in
  Pi deletes that saved token file (other cached files in the folder remain until deleted).
- One Google login per Pi: signing in with Google again replaces it, for every Antigravity provider there.
- Linux needs glibc (Google publishes no musl build). On Intel Macs some of Google's builds hang at start.

Has npm dependencies: `npm ci --omit=dev --omit=peer` in this folder before installing it. One of them (`unzipper`) is not
bundled (`chord.external`), so Pi Roam needs a restart to load a new install. The tests run a fake server
(`test/fake-agent.mjs`) in temporary folders: no network, no Google account, no installed runtime.

After any edit: `npm run format && npm run check && npm test && pi-roam plugin check . && pi-roam apply`.
