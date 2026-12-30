# Pi Roam plugins

Personal plugins for Pi Roam, one per folder. Install one with `pi-roam plugin install --yes <folder>`.

- [`layout`](layout/README.md): desktop look after Herdr (title strip, session sidebar, pane frames) and its keys. A session with an unanswered `ask_user` question is yellow, "Needs you".
- [`alerts`](alerts/README.md): a macOS banner and sound when a session asks you a question.
- [`bottom-terminals`](bottom-terminals/README.md): a terminal panel at the bottom of a session, over Pi Roam's own terminals.
- [`chat-tab`](chat-tab/README.md): the chat's tab says `folder/name` over `machine - branch`, after Herdr, in place of "Chat".
- [`status-bar`](status-bar/README.md): a footer with machine load and plan usage, and a Settings button.
- [`text-editor`](text-editor/README.md): a text editor for files where a session runs: tabs, save, reload, conflicts.
- [`window-padding`](window-padding/README.md): even room at the window's edges, until Pi Roam minds macOS 26's corners.

One plugin per feature, so each can be turned off alone (`pi-roam plugin off <name>`). Together only when they replace the
same part of the page: Pi Roam keeps one replacement per part.

Machine names, paths and other local settings stay out of the repository: each plugin reads them from the machine
(for example `~/.config/pi/status-bar.json`).

MIT licensed (see `LICENSE`).
