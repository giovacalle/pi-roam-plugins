# Text editor

A small text editor for files where a session runs — this Mac, and an SSH host such as `box-a`: open, edit, save,
reload when something else changes the file, and a conflict banner when both sides changed it.

- Its own entry in the session panes' "+" menu (`Text editor`): a tab that chooses a machine and a file (Pi Roam's own
  file picker), then the editor opens a tab per file, titled by the file's name.
- `Cmd+S` saves, `Cmd+O` opens another file in a tab of its own, `Cmd+F` searches (CodeMirror's own find bar). The keys
  are Pi Roam commands, so `keybindings.json` can change them.
- Every 3 s (and when the window comes back) an open file's size and last change are asked: a change made otherwise
  (the agent, git) reloads a clean buffer by itself; a dirty one keeps your text and shows the conflict banner:
  **Reload theirs** (drop your edits, take the disk) or **Save mine over it** (write your text over what is there now).
- Unsaved edits survive switching tabs and a plugin reload/apply: kept in a page slot, and in browser storage
  (`evict: "last"`). If the storage refuses them the editor says so under the toolbar ("Unsaved edits can't be kept on
  this device…"): save before leaving.
- Reads and writes go through Pi Roam's machine host (`reachMachine` → the machine's `ExecutionEnv`), the same road
  Pi Roam's Files take.

## What it keeps, and what it refuses

- **Permissions**: a save writes the text into a temp file beside the target, copies the target's mode onto it (POSIX:
  `stat` + `chmod`; refused if the mode can't be kept), flushes it, then renames it onto the target. The file the rename
  replaces keeps its mode and, where the user may keep it, its ownership; a link to the file is followed once when
  opened (the canonical path is what is saved).
- **Line endings**: the file's dominant ending (`lf`, `crlf`, `cr`) is kept on every save; a file whose lines end
  differently in different places is refused (mixed line endings) rather than rewritten.
- **Encoding**: UTF-8, UTF-8 with a byte order mark, UTF-16LE/BE with one — each kept on save.
- **Binary and too large**: a file with a NUL byte, or not UTF-8, is refused as binary; a file over 512 kB is refused
  as too large (Pi Roam's own text read stops at 1 MiB, and the page link carries at most 1 MiB a frame).
- **Save conflicts**: the file on disk must still be the one the tab opened, named by the SHA-256 of its bytes (not
  mtime). A save whose snapshot no longer matches writes nothing and answers the conflict with what is there now.
  Residual race: the snapshot is compared once more just before the rename, but there is no atomic compare-and-swap on
  a filesystem — someone writing the same file in the same instant could still be overwritten. The same window Pi
  Roam's Files has.
- **Who may edit**: a person with **Use** on the machine at the workspace — exactly what Pi Roam's own Files asks to
  upload or make a folder there (`placeAccess` from `pi.files`' server contract), no wider and no role of its own.

## Limits worth knowing

- Reload is a poll (3 s), not a filesystem watch: a change shows within 3 s, sooner when the window regains focus.
- One save at a time per tab; a save that changed line endings or encoding of a mixed file is never attempted.
- The editor bundles CodeMirror 6 (`@codemirror/*`) in its own script, in a shadow root (the page's CSP refuses
  inline styles); languages coloured: Markdown, JavaScript/TypeScript, JSON, CSS, HTML, Python; anything else plain.
- It depends on the public contracts it imports: `FilePicker` (`/v1/web/files`), `useSessionSide`/`sidePart`
  (`/v1/web/transcript`), `useMachines`, `useConversationLocation`, `placeAccess` (`/v1/server/files`),
  `MachineConnections`/`reachMachine` (`/v1/server/environments`), page slots and commands. A Pi Roam update that
  changes any of them shows here first.

## Open points

- No atomic CAS on the filesystem (see "Save conflicts"); the pre-rename re-check narrows the window.
- A save keeps the file's mode only: ownership and extended attributes are not copied explicitly (the rename keeps
  whatever the temp file the user made has).
- A draft in browser storage can be evicted as a whole (the slot is one record per file); the editor never loses a
  dirty buffer without saying so first.
- A file over 512 kB refused as too large has no snapshot (`base`), so it can't be overwritten from here — open it in a
  terminal or a smaller editor.

After any edit: `npm run format && npm run check && pi-roam plugin check . && pi-roam apply`.
