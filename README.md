# Pi Roam plugins

Personal plugins for [Pi Roam](https://pi.dev), one per folder, built and tested against Pi Roam 1.12.0.

Install one with `pi-roam plugin install --yes <folder>`, or list the folder as a source in `~/.config/pi/server/default/pi.json`
and run `pi-roam apply`. A plugin with npm dependencies keeps them in its own folder: run `npm ci --omit=dev --omit=peer`
there first (`text-editor` and `antigravity`).

- [`layout`](layout/README.md): desktop look after Herdr (title strip, session sidebar, pane frames) and its keys. A session with a pending Inbox request is yellow, "Needs you".
- [`alerts`](alerts/README.md): a macOS banner and sound when a session needs you, finishes a turn, or fails.
- [`antigravity`](antigravity/README.md): Google Antigravity's models in Pi, with a Google account or a Gemini API key.
- [`bottom-terminals`](bottom-terminals/README.md): a terminal panel at the bottom of a session, over Pi Roam's own terminals.
- [`chat-tab`](chat-tab/README.md): the chat's tab says `folder/name` over `machine - branch`, after Herdr, in place of "Chat".
- [`status-bar`](status-bar/README.md): a footer with machine load and plan usage, and a Settings button.
- [`text-editor`](text-editor/README.md): a text editor for files where a session runs: tabs, save, reload, conflicts.
- [`window-padding`](window-padding/README.md): even room at the window's edges, until Pi Roam minds macOS 26's corners.

One plugin per feature, so each can be turned off alone (`pi-roam plugin off <name>`). Together only when they replace the
same part of the page: Pi Roam keeps one replacement per part.

## What each plugin touches

| Plugin | Replaces or adds | Leans on | Needs |
| --- | --- | --- | --- |
| [`layout`](layout/README.md) | `TitleBarView`, `RailView`, `RailFootView`, `PaneLayout`, `StartComposer`, `Hero`, `ShowAround` | the published `/v1/web/*` tokens and `RequestInbox` for "Needs you"; Pi Roam's sidebar markup and a copy of `plugins/coding/start-composer.tsx` for the start screen | — |
| [`alerts`](alerts/README.md) | nothing drawn: an Inbox & session watcher and a server facet | `RequestInbox`, `SessionWorkspace` selection, `admitOwner` | macOS (`osascript`) |
| [`antigravity`](antigravity/README.md) | a model provider: its server, worker and settings page | `ModelProvider`, `CredentialFlows`, `Secrets`, `ModelProviderCode`; Google's `agy-acp-server` over ACP | npm packages; a Google account or a Gemini API key |
| [`status-bar`](status-bar/README.md) | a footer (`pageHold`), the Settings button and the `Readings` server facet | `ModelProvider.authorize`, Pi Roam's coding-app markup for the footer's place; SSH aliases from `~/.ssh/config` and Claude Code's keychain when there | `python3` for plan usage |
| [`chat-tab`](chat-tab/README.md) | the chat tab's title, in the DOM | `data-pane-tab="transcript"`: Pi Roam's markup, not a published token | — |
| [`bottom-terminals`](bottom-terminals/README.md) | a panel under the chat | `pi.terminals.pane` in `SessionParts`, the session frame's markup; the built-in `pi.terminals` stays on | — |
| [`text-editor`](text-editor/README.md) | an entry in the panes' "+" menu | `reachMachine` and the machine's `ExecutionEnv`; the built-in `pi.files` stays on | npm packages (CodeMirror) |
| [`window-padding`](window-padding/README.md) | the `--window-edge` CSS variable | — | — |

`chat-tab`, `bottom-terminals`, `status-bar` and `layout` (its sidebar and start screen) lean on Pi Roam markup or a
structure Pi Roam does not publish, so check them after an upgrade; the rest use published tokens and contracts.
`layout` is a look: turn it off and the rest keeps working.

## What a machine needs

- **Pi Roam 1.12.0** (each plugin's peer dependency is `^1.12.0`). Plugins that lean on markup Pi Roam does not publish
  (the table above says which) have to be checked after an upgrade; their READMEs say why.
- **`python3`** for `status-bar`'s plan usage (`usage.py`, standard library only); Claude Code's keychain entry or
  `~/.claude/.credentials.json` for Claude's numbers, and the agy ACP binary for Antigravity's.
- **A Google account or a Gemini API key** for `antigravity`, which downloads Google's `agy-acp-server` (about 100 MB) on
  first use. Its native tools run without asking: read its README first.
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
