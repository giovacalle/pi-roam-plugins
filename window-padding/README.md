# Window padding

The same room (12px) between the window's left, right and bottom edges and what is in it, clear of the round corners of
macOS 26. Pi Roam 1.12.0 tells the page the title bar's place but nothing of the corners. Turn this off once it does.

It only sets `--window-edge` on the page (`EDGE` in `web.tsx`). A plugin that draws at the window's edge reads it as
`var(--window-edge, 8px)`, so without this plugin the room is 8px: `layout`, `status-bar` and `bottom-terminals`. Pi
Roam's own pages don't read it.

After any edit: `npm run format && npm run check && pi-roam plugin check . && pi-roam apply`.
