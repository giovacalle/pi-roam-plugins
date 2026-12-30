# Chat tab

The chat's tab says where the session is in place of "Chat", in two lines after Herdr:

```
folder/session name
machine - branch
```

The folder is dimmed, and the machine and the branch each have Herdr's icon. A long line ends in an ellipsis; hovering
shows all of it, with the folder's path. The branch is read again as a run starts or ends. The tab has no border, and no
fill either while it is alone (without `layout`, Pi Roam's own tab lines stay). What isn't known is left out, as is a
folder Pi Roam made for a session without one. "Chat" stays until the session has a name. A phone has no tabs, so
nothing changes there.

With `layout`, the tab strip of every pane grows from 36 to 52px while the tab has its two lines, so they have room
around them and the panes stay level.

Pi Roam 1.12.0 has no way for a plugin to set the chat tab's title, so `chat-tab.tsx` draws into an element it puts after
the title, found by `data-pane-tab="transcript"`. When Pi Roam renames that, the tab says "Chat" again and nothing else
breaks.

After any edit: `npm run format && npm run check && npm test && pi-roam plugin check . && pi-roam apply`.
