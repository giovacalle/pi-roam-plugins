# Right sidebar

A sidebar on the right of a session with Pi Roam's own Files and Changes views, beside the chat.

- Open it with the button at the title bar's end or Cmd+Option+B. Drag its left edge to resize it.
- A file picked there opens as a tab in the session's panes.
- Open, tab and width are remembered and shared by every session.

Works with or without the `layout` plugin. `layout` draws its own title bar, so it places this button by its id
(`pi-roam-right-sidebar.toggle`).

After any edit: `npm run format && npm run check && pi-roam plugin check . && pi-roam apply`.
