# Alerts

A macOS banner and the system alert sound when a session asks you a question (`ask_user`), so you notice while you are
away from Pi Roam. macOS only: the banner is `osascript`.

- The page watches the Inbox (`RequestInbox`) for `Question` requests nobody has answered, and asks this machine's
  server to alert for every new one (`question-alert.ts` picks them, `web.tsx` watches).
- The server runs `osascript` with `display notification … sound name "Glass"` on the machine Pi Roam runs on
  (`server.ts`, `mac-notify.ts`). Only an owner's page is answered; the words travel as arguments, never inside the
  script.
- Each question is told once per page: a reload tells the ones still waiting again.
- Quiet while the page has the focus: `layout` turns the session and its tab yellow ("Needs you") there. Closed app,
  no page, no alert: the watcher lives in the page.
- macOS suppresses banners from apps under Focus; the app's own notification permission applies.

Works with or without the `layout` plugin.

After any edit: `npm run format && npm run check && npm test && pi-roam plugin check . && pi-roam apply`.
