# Pi Roam layout

The one plugin that reshapes Pi Roam's desktop look after Herdr: title strip, session sidebar and pane frames.

## Variants

`ACTIVE_VARIANT` at the top of `web.tsx` picks one:

- `"spaces"` (active): dark shell. Title strip with the sidebar and new session buttons, session cards under Inbox /
  Working / Away, framed panes.
- `"pilot"`: compact top bar with a breadcrumb and tighter panes, Pi Roam's own look elsewhere.

After any edit: `npm run format && npm run check && npm test && pi-roam plugin check . && pi-roam apply`.

## Needs you

A session with an unanswered Inbox request (`Question`, `ask-next`, elevation, or any plugin request) is yellow and
says "Needs you", and sits first in the Inbox, after Herdr's blocked agents. Pi Roam sets no such attention on a
session (`plugins/sessions/facts.ts`: the World's `needs-you` has no producer), so `waiting-sessions.ts` reads the
pending actionable requests of the Inbox (`RequestInbox`, `actionablePage`) and names their sessions. The `alerts`
plugin is what tells you when you are away.

## Right click on a card

Archive (Restore under Away) for anyone let in on the session, and Delete… for who may move the session. Delete… asks
first and can't be undone; an open session is left once it is gone. `npm run test:page` covers it: it needs Node 26 on
the `PATH` and a Chromium (`CHROMIUM_BIN`, or Playwright's).

## Away cards

Archiving a session sets a per-person `Away` mark (`sessions-list.ts`) rather than Pi Roam's native workspace archive,
so clicking any card in Inbox, Working or Away opens the session directly without restoring it first. If a session in
Away receives a new message, it leaves Away automatically and returns to Working / Inbox.

Sessions already archived natively by Pi Roam still appear under Away: clicking one converts it to mark-away and opens
it without landing it in Inbox, and until then its folder, machine and branch come from `session-memory.ts` in
`localStorage`.

## Start screen

`start-composer.tsx` is a trimmed copy of Pi Roam 1.12.0's own (`plugins/coding/start-composer.tsx`): its project,
device and folder picker is one internal component, so splitting it means replacing the whole `StartComposer`. After a
Pi Roam upgrade, compare the two. Dropping its line in `web.tsx` brings the built-in screen back.

- Sending starts the new session in the background, stays on the start screen with the composer cleared, and blurs focus
  out of it so the session runs in Working without interrupting.
- Another device keeps the project but works in a scratch folder there, until a folder is picked.
- Another project brings its own folder, and the device that folder is on.

## Title bar at the end

The bar shows the panel buttons of the other plugins at its end, by their ids (`BAR_END_ITEMS` in `spaces.tsx`):
`pi-roam-bottom-terminals.toggle`. A plugin that is off simply has none.

## Keys

| Keys | Does |
| --- | --- |
| Cmd+N | New session |
| Cmd+B | Show or hide the sidebar |

Pi Roam reads them live from its own config, not from the plugin: `keybindings.json` here is the copy to install on a
new machine, and to update when they change.

```sh
cp keybindings.json ~/.config/pi/server/default/keybindings.json
```

In the message box Cmd+B would be bold; `SpacesRailFootView` takes it first, only while Cmd+B is the sidebar's key.
