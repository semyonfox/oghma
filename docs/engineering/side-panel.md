# Notes Side Panel

> **Status:** Active behaviour contract
>
> **Last reviewed:** 2026-12-25
>
> **Source of truth:** [`note-inspector-panel.tsx`](../../src/components/notes/note-inspector-panel.tsx), [`editor-pane.tsx`](../../src/components/editor/editor-pane.tsx), [`layout.ts`](../../src/lib/notes/state/layout.ts), [`file-spec.ts`](../../src/lib/notes/utils/file-spec.ts), and [`save-indicator.ts`](../../src/lib/notes/state/save-indicator.ts)

The notes workspace shows one main note (pane A) and one side panel. Everything
that opens beside the note is a tab in that panel, whether it is a file, an AI
chat, Details or Tasks. This document owns the tabs, how files move between the note and the
panel, and where the save affordance lives. The editor and renderer contract
itself belongs to [Markdown rendering](markdown-rendering.md).

File tabs need the desktop layout. Below `1024px` the panel is a drawer that
only holds tools, files open as pages, and `activePane` is always `A`.

## Tabs

Three lists hold what is open: `sideFiles` for files, `chats` for AI chats and
`openTools` for Details and Tasks. `rightPanelTab` says what is on screen.
`file` shows `paneB` (always a member of `sideFiles`), `ai` shows the chat in
`chatId`, `empty` means every tab is closed, and the others show a tool.
`shownSideTab()` turns that into one tab id.

- **Files stay put.** A file tab can hold any slides, PDF or note, and changing
  the main note does not touch it.
- **A lecture's own slides.** Opening a lecture from the list, or its "Original
  PDF" control, goes through `openNoteSource()`, which adds the slides as a tab
  marked `sourceOf`. They come into view unless the reader is on a chat, a tool
  or a file they picked. The last lecture's slides stay as a tab, and only the
  last three such tabs are kept. Picking a tab beside any other note clears
  `sourceOf`, so from then on it stays in view and is never closed for them.
- **Chats.** Each chat tab is one chat session. It keeps the note its first
  question was about, and says so when another note is open. Until that question
  it has no session and follows the main note, and there is only ever one such
  unused chat. "Ask about this note" goes to that note's chat, then to the unused
  one, then opens a new one. Past chats come from the same list as the AI Chat
  page, and a chat that already has a tab goes to it.
- **Closing a chat tab** never deletes the chat. The answer carries on in the
  worker and the chat is in the list. Deleting a chat from the list closes its tab.
- **Details and Tasks** open once each and always describe the main note.
- **Any tab can be closed.** The plus button and an empty panel list the same
  choices (`side-panel-choices.tsx`), and Ctrl K can open each tool too.
- **Order.** `tabOrder` can name closed tabs, so read it through `sideTabs()`,
  which returns what is open in the order it shows. New tabs go last. Tabs move
  by dragging, from the right click menu, or with Ctrl Shift and an arrow key.

- **Limits.** Eight file tabs, where the one used longest ago makes room, and
  eight chats. Note specs lose their `sourcePath` (the whole body) before they
  are stored, because all of this lives in localStorage.
- **Hidden tabs.** The last side note, the last three other files and every chat
  shown so far stay mounted while another tab is showing. They are `invisible`
  and `inert` rather than `display: none`, so they keep their size and scroll
  position. The PDF viewer also remembers its page until the browser tab reloads,
  which covers closing the panel.
- **Fill the window** covers the whole workspace until Escape, the same button or
  a change of main note. The hidden note and file tree are `inert` meanwhile.
- **Drafts.** Draft ownership (`draftOwner`) is unique per open copy of a note.
  A note open in the main pane and in any side tab, shown or not, must never
  share an owner, or one copy would adopt the other's unsaved text.
- **Old saved layouts.** The tools used to be fixed, so a layout without `chats`
  gets one unused chat plus the tool that was showing, and the PDF that was
  showing counts as its note's own slides. Before tabs, `paneB` was a separate split.
  `merge` turns a saved one into a tab and opens the panel.

## Moving files

Pane headers and file tabs are draggable. A drag writes a single typed entry,
`FILE_DRAG_MIME` (`application/x-oghmanotes-file`), carrying
`{ file, sourcePane }`. Drops read it back through `parseFileDragPayload()`,
which validates every field and returns `null` rather than throwing. A drag
with no `sourcePane` came from the tree. Every side tab also carries
`SIDE_TAB_MIME`, which only the tab strip reads, to reorder it.

The side panel is one drop target. The main note is too while the panel is
open. With the panel closed, dropping on the right half of the note opens the
file in the panel.

The drop is one call to `placeFileInPane(file, target, source)`, and the store
owns the whole decision:

| `source` | Result |
|---|---|
| equals `target` | focus and selection only, the file does not move |
| a side tab, `target` is the main note | the two trade places, the old main note takes the tab's position |
| the main note, `target` is the panel | the same trade, only while a file tab is showing |
| absent (tree drag), `target` is the panel | the file opens as a tab |
| absent (tree drag), `target` is the main note | the file becomes the main note, the side tabs stay |

Moves between the two are a *swap* in one store update. Writing the dragged file
into the target without clearing the source would destroy whatever the target
held and leave the dragged file open twice.

## Notes and their source files

An extracted note and the file it came from open side by side. Since
2026-10-21, `GET /api/notes/:id` returns `sourceFile` (`id`, `title`, `s3Key`,
`mimeType`) when `extracted_from_note_id` points at a live file. `EditorPane`
then shows an "Original PDF" control next to the filename, which opens that
file as a side tab. On phones the same action is in the note menu and
navigates instead. The PDF viewer's existing banner covers the other direction.

Clicking an internal link to a file (PDF, image, video) opens it in a side tab
on desktop through `openLinkedFileBeside()`, so reading the source never
replaces the note being written. Links to notes still navigate.

Dropping or pasting a PDF into a note uploads it with `besideNoteId`, which
puts the new file in the same folder as the note, then inserts a portable
`/notes/<uuid>` link at the drop point. The PDF is never rendered inside the
note body. The editor only calls `preventDefault()` on these events:
ProseMirror then skips them, and its drop cursor still clears itself. Pane
drag targets react only to `FILE_DRAG_MIME`, so desktop file drags don't light
up the split overlay.

The workspace is rendered from `src/app/notes/layout.tsx` through
`NotesShell`, and the pages return `null`. As a page it was keyed by the
`[id]` segment and remounted on every note change, which reset the file tree's
scroll to the top.

## Save affordance

The save button lives in the pane header, next to the filename. It used to be
absolutely positioned over the editor's toolbar row, which put a page-coloured
element on top of the toolbar surface and forced the toolbar to reserve dead
space at its right edge.

`MarkdownEditor` does not render the control. It publishes `{ state, save }`
into the `save-indicator` store and `EditorPane` renders it.

That store is keyed by **file id, not by pane**. This is deliberate: a
pane-keyed indicator would have to be re-synchronised by hand on every swap,
and any path that moved a file without knowing about the indicator would leave
the dirty marker on the wrong side. Keyed by file, the indicator travels with
the note for free and `placeFileInPane` needs no knowledge of it.

| State | Presentation | Interactive |
|---|---|---|
| `saved` | dimmed check glyph | no |
| `saving` | spinning arrow, `role="status"` | no |
| `dirty` | amber cloud-upload, "Unsaved" | click saves |
| `error` | red triangle, "Save failed" | click retries |

The text label is hidden below `md`; the icon and accessible name remain.
`Ctrl`/`Cmd`+`S` continues to work independently of the button.

Removing the floating button freed the editor toolbar to run the full width of
the pane. It scrolls horizontally with hidden scrollbars rather than wrapping,
so the full set of block and formatting options stays reachable in a narrow
split pane.

## Preserving the open editor

The workspace panel group keeps the same React identity when the side panel
opens or closes. That resizes the existing editor instead of
unmounting it, preserving its scroll position, selection, unsaved content, and
PDF zoom state. Phone inspector drawers likewise leave the primary editor
mounted. The Android WebView uses these same components, so this behavior
ships with the website and does not require an APK update.

`FileRenderer` is memoized so header-only updates do not render its viewer
again. Markdown editors subscribe to sync-status actions individually instead
of subscribing to every note's sync status.

PDF pages use one display width for both lazy placeholders and rendered
canvases. Zoom uses the first loaded page's dimensions, and fit mode follows
the pane's measured content width. Loading another page therefore cannot
widen the document and shift the visible page sideways.

## Load failures and empty panes

A failed note fetch no longer closes the pane. The editor confirms with
`GET /api/notes/:id?fields=id`, and only a 400, 403 or 404 dismisses it. On any
other failure (offline, 5xx, 429) the cached or drafted copy stays open, or the
pane shows a "Try again" state when there is nothing local. Drafts are also
flushed on `pagehide` and `visibilitychange: hidden`, because Android WebView
often skips `beforeunload`.

The empty-pane and first-run UI lives in
[`pane-empty-state.tsx`](../../src/components/editor/pane-empty-state.tsx).

## Known cost

`EditorPane` renders `FileRenderer` with `key={file.fileId}`, so swapping the
main note with a side tab rebuilds both viewers. A note open in the panel is a
second live Milkdown instance with its own plugins, fetch and draft timer, which
is why only one side note stays mounted at a time.
