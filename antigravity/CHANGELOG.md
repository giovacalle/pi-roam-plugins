## [0.1.0]

### Added

- First version: a model provider over Google's Antigravity ACP server, ported from `pi-antigravity-acp-provider` (a fork
  of `zacbemis/pi-antigravity-acp-provider`).
- Sign-in with Google (link and pasted callback, completing by itself on this machine's browser) or with a Gemini API
  key checked with a one-word request, for the Pi's owners.
- The server's runtime, downloaded from Google and checked against the bundled runtime list; its version, check and
  update in the settings.
- Models discovered from the server and kept for 24 hours, with thinking levels and image input.
- Pi's tools over a loopback MCP bridge: a waiting call survives the end of the model step that made it.
- Settings for the context window and the shared process, and a usage card with what is left of each quota.
