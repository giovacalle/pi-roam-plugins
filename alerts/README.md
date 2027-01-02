# Alerts

A macOS banner and the system alert sound when a session needs you (any actionable Inbox request), finishes a turn
("Done"), or fails ("Failed"), so you notice while you are away from Pi Roam. macOS only: the banner is `osascript`.

- The page watches the Inbox (`RequestInbox`) for any actionable request (`Question`, `ask-next`, elevation, or any
  plugin request) and watches live sessions (`AlertSessions`) for transitions to Done or Failed (`question-alert.ts`,
  `session-alert.ts`, `web.tsx`).
- The server runs `osascript` with `display notification … sound name "Glass"` on the machine Pi Roam runs on
  (`server.ts`, `mac-notify.ts`). Only an owner's page is answered; the words travel as arguments, never inside the
  script.
- The first read seeds existing pending requests and session states without alerting, so reloads never replay old
  banners.
- Quiet while the page has focus, and events seen while focused are recorded so switching away (`blur`) never fires
  retroactive alerts. Closed app, no page, no alert: the watcher lives in the page.
- macOS suppresses banners from apps under Focus; the app's own notification permission applies.

Works with or without the `layout` plugin.

After any edit: `npm run format && npm run check && npm test && pi-roam plugin check . && pi-roam apply`.
