# Pi Roam plugins

Personal plugins for Pi Roam, one per folder. Install one with `pi-roam plugin install --yes <folder>`.

- [`layout`](layout/README.md): desktop look after Herdr (title strip, session sidebar, pane frames) and its keys.
- [`right-sidebar`](right-sidebar/README.md): files and changes in a sidebar on the right of a session.
- [`bottom-terminals`](bottom-terminals/README.md): a terminal panel at the bottom of a session, over Pi Roam's own terminals.
- [`status-bar`](status-bar/README.md): a footer with machine load and plan usage.

One plugin per feature, so each can be turned off alone (`pi-roam plugin off <name>`). Together only when they replace the
same part of the page: Pi Roam keeps one replacement per part.
