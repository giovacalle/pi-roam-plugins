# Bottom terminals

A terminal panel at the bottom of a session, drawn by Pi Roam's own terminals plugin (`pi.terminals`): the session's
terminals, its list, New and the footer, in a panel under the chat.

- Open it with the button at the title bar's end or Cmd+Option+T. Drag its top edge to resize it, up to what leaves the
  chat room.
- It is the Terminals pane itself (the `pi.terminals.pane` side entry), looked up in `SessionParts` and drawn in the
  panel's frame, so terminals run where the session works, over SSH on a remote host too.
- Closing the panel hides it and ends nothing: the pane stays mounted, hidden (as Pi Roam's own pane grid keeps it),
  so its view stays attached and a command typed just before closing is not lost. The terminal keeps running on its
  machine's daemon, and opening the panel again shows it as it is. The terminal shown is kept per session.
- Pi Roam's own Terminals pane (its "+" menu, Open terminal) still opens in the pane grid: both show the same session
  terminals.
- The keyboard follows the panel: opening it (the button or the shortcut), making a new terminal or picking another in
  the list puts it in the terminal; closing the panel gives it back to the message box. A reload, or another session
  where the panel is already open, leaves the focus where it was.
- Open and height are remembered and shared by every session.

Works with or without the `layout` plugin. `layout` draws its own title bar, so it places this button by its id
(`pi-roam-bottom-terminals.toggle`).

Pi Roam has no official place for a bottom panel: this one is drawn from a spot meant for commands only (see
`web.tsx`) and relies on the session frame's markup, so check it after every Pi Roam update.

After any edit: `npm run format && npm run check && npm test && pi-roam plugin check . && pi-roam apply`.
