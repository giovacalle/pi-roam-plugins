# Text editor

A small text editor for files where a session runs — this Mac, and an SSH host: open, edit, save,
reload when something else changes the file, and a conflict banner when both sides changed it.

- Its own entry in the session panes' "+" menu (`Text editor`): a pane beside the chat, as Files, listing the folder the
  chat works in on its machine. A file picked there opens in a tab of its own next to the list, titled by its name. Only
  a chat with no folder shows a choice of machine.
- `Cmd+S` saves and `Cmd+O` opens another file in a tab of its own: both are Pi Roam commands, so `keybindings.json` can
  change them (and no browser save dialog opens). `Cmd+F` is CodeMirror's own find bar inside the editor, not a Pi Roam
  command.
- Every 3 s (and when the window regains focus) an open file's size and last change on disk are asked. A change made
  otherwise (the agent, git) reloads a clean buffer by itself; a dirty one keeps your text and shows the conflict
  banner: **Reload theirs** (drop your edits, take the disk) or **Save mine over it** (write your text over what is
  there now).
- Unsaved edits survive switching tabs and a plugin reload/apply: kept in a page slot, and in browser storage
  (`evict: "last"`). If the storage refuses them the editor says so under the toolbar ("Unsaved edits can't be kept on
  this device…"): save before leaving. A refusal at the very moment a closed tab is unmounted can't be shown (the
  component is gone) — the flush is best effort.
- Reads and writes go through Pi Roam's machine host (`reachMachine` → the machine's `ExecutionEnv`), the same road
  Pi Roam's Files take. After a save, the path the editor holds is the canonical one the read answered: a save never
  re-resolves a link that was retargeted meanwhile. A draft carries that canonical path too: restored after a link was
  retargeted, it shows as a conflict instead of writing through the new target.

## What it keeps, and what it refuses

- **Permissions**: a save that replaces an existing file on a POSIX machine creates a private temp file (0600) beside
  the target, copies the target's mode onto it (`stat` + `chmod`; the save is refused if the mode can't be kept),
  flushes it and renames it onto the target. The mode and the executable bit are kept; ownership is whoever saves (a
  file owned by another user that you may replace through its folder ends up yours). A file made anew (the target was
  deleted) gets the machine's ordinary mode for a new file (`0666` under its umask). The temp file is removed on every
  failure path — a cancelled save included — and its removal reported if it fails. A save never follows a link at the
  file's own name: a file replaced by a link to another is a conflict, not written through (the link is not replaced
  either — reload the file to open what it now points at).
- **Line endings**: the file's line ending (`lf`, `crlf`, `cr`) is kept on every save; a file whose lines end
  differently in different places is refused (mixed line endings) rather than rewritten.
- **Encoding**: UTF-8, UTF-8 with a byte order mark, UTF-16LE/BE with one — each kept on save.
- **Binary and too large**: a file with a NUL byte, or not UTF-8, is refused as binary. A file over 512 kB is refused
  as too large (Pi Roam's own text read stops at 1 MiB; the page link carries at most 1 MiB a frame). No snapshot reads
  more than 8 MiB + 1 byte of a file: a larger file is never hashed, is refused as too large, and no save can overwrite
  it from here (its conflict offers only leaving it alone).
- **Save conflicts**: the file on disk must still be the one the tab opened, named by the SHA-256 of its bytes (not
  mtime). A save whose snapshot no longer matches writes nothing and answers the conflict with what is there now. This
  plugin's saves of one file on one machine are queued one behind the other (whatever session asked), and the snapshot
  is checked once more just before the rename. Residual race: there is no atomic compare-and-swap on a filesystem —
  another process writing the same file in the same instant could still be overwritten, and a plugin reload between
  two saves starts a fresh queue. The same window Pi Roam's Files has.
- **Who may edit**: a person with **Use** on the machine at the workspace — exactly what Pi Roam's own Files asks to
  upload or make a folder there (`placeAccess` from `pi.files`' server contract), no wider and no role of its own.

## Limits worth knowing

- Reload is a poll every 3 s, not a filesystem watch: a change shows within 3 s, sooner when the window regains focus.
- The editor bundles CodeMirror 6 (`@codemirror/*`) in its own script, in a shadow root (the page's CSP refuses inline
  styles); languages coloured: Markdown, JavaScript/TypeScript, JSON, CSS, HTML, Python; anything else plain.
- It depends on the public contracts it imports: `FilePicker` (`/v1/web/files`), `useSessionSide`/`sidePart`
  (`/v1/web/transcript`), `useMachines`, `useConversationLocation`, `placeAccess` (`/v1/server/files`),
  `MachineConnections`/`reachMachine` (`/v1/server/environments`), page slots and commands. A Pi Roam update that
  changes any of them shows here first.

## Open points

- No atomic compare-and-swap on the filesystem (see "Save conflicts"); the queue and the pre-rename re-check narrow the
  window to another process writing the same file at the same instant.
- A save keeps the file's mode only (see "Permissions"): ownership and extended attributes are not copied.
- A draft in browser storage is one record per file and can be evicted as a whole; the editor shows the refusal when
  it can. A tab drops the draft only when it is its own (it wrote one this visit) and the buffer is back to the disk's
  text — undoing an edit removes it. Two editor tabs of the same file (in one browser page or in two) share the file's
  draft record: the last that typed writes it, and a plain disk change never removes a record its tab didn't write.
- A file over 512 kB refused as too large can't be overwritten from here (it has a snapshot only up to 8 MiB, and an
  overwrite needs the person to click it).
- A draft restored onto a file that is now missing, binary or too large shows as a conflict over the file's refusal:
  "Save mine over it" is offered when the file can be replaced (a deleted file), never for one that can't be compared
  (past 8 MiB). An empty draft over a deleted file stays dirty (no baseline) until saved or dropped.

Its CodeMirror packages are npm dependencies: run `npm ci --omit=dev --omit=peer` in this folder once, before the
first `pi-roam apply`.

After any edit: `npm run format && npm run check && npm test && pi-roam plugin check . && pi-roam apply`.
