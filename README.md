# Pi Roam plugins

Personal plugins for [Pi Roam](https://pi.dev), one per folder, built and tested against Pi Roam 1.12.0.

Install one with `pi-roam plugin install --yes <folder>`, or list the folder as a source in `~/.config/pi/server/default/pi.json`
and run `pi-roam apply`. A plugin with npm dependencies keeps them in its own folder: run `npm ci --omit=dev --omit=peer`
there first (`text-editor` is the only one today).

- [`layout`](layout/README.md): desktop look after Herdr (title strip, session sidebar, pane frames) and its keys. A session with an unanswered `ask_user` question is yellow, "Needs you".
- [`alerts`](alerts/README.md): a macOS banner and sound when a session asks you a question.
- [`bottom-terminals`](bottom-terminals/README.md): a terminal panel at the bottom of a session, over Pi Roam's own terminals.
- [`chat-tab`](chat-tab/README.md): the chat's tab says `folder/name` over `machine - branch`, after Herdr, in place of "Chat".
- [`status-bar`](status-bar/README.md): a footer with machine load and plan usage, and a Settings button.
- [`text-editor`](text-editor/README.md): a text editor for files where a session runs: tabs, save, reload, conflicts.
- [`window-padding`](window-padding/README.md): even room at the window's edges, until Pi Roam minds macOS 26's corners.

One plugin per feature, so each can be turned off alone (`pi-roam plugin off <name>`). Together only when they replace the
same part of the page: Pi Roam keeps one replacement per part.

## What a machine needs

- **Pi Roam 1.12.0** (each plugin's peer dependency is `^1.12.0`). Plugins that draw into Pi Roam's own markup
  (`chat-tab`, `bottom-terminals`, `layout`'s start screen) have to be checked after an upgrade; their READMEs say why.
- **`python3`** for `status-bar`'s plan usage (`usage.py`, standard library only); Claude Code's keychain entry or
  `~/.claude/.credentials.json` for Claude's numbers, and the agy ACP binary for Antigravity's.
- **macOS** for `alerts` (its banner is `osascript`); `status-bar` uses macOS's keychain and `security` there and
  files elsewhere.
- **Node and npm** only for development, not at runtime.

## Working on one

```sh
cd <plugin>
npm ci --ignore-scripts            # once
npm run format && npm run check && npm test
pi-roam plugin check . && pi-roam apply
```

Machine names, paths and other local settings stay out of the repository: each plugin reads them from the machine
(for example `~/.config/pi/status-bar.json`).

MIT licensed (see `LICENSE`).
