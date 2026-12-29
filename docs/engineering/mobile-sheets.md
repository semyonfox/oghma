# Phone sheets and popups

The phone app uses the website inside a WebView. The surfaces below therefore share the same dismissal code. Dragging starts only on `data-sheet-drag`, used by the handle and title bar. The handle is 44 px tall. Body scrolling and editing never start a dismissal.

A pull of 64 px closes the surface. A flick needs at least 24 px and a recent downward speed of 0.5 px per millisecond. Short pulls return to rest. Reduced motion removes that transition. Touch, mouse and pen use the same boundary. Tablet side drawers retain their outward direction.

`SheetPanel` retains Headless UI's dialog semantics and focus management. The menu and popover adapters retain the library's own close callbacks, keyboard controls and focus return. The listbox adapter invokes its existing Escape cancellation without selecting a value.

## Inventory

This inventory comes from the source at the base of this change. "Existing drag" means it used the earlier hook, which accepted pulls from content at scroll-top and required 64 px. The browser checks exercise the shared surfaces with made-up material, rather than every signed-in route below.

| Surface | Source | Before | Now |
| --- | --- | --- | --- |
| More navigation | `navigation/mobile-bottom-navigation.tsx` | Existing drag | Shared panel and handle |
| Library options and filters | `notes/mobile-library.tsx` | Existing drag | Shared panel and handle |
| New note and folder | `notes/mobile-library.tsx` | Existing drag | Shared panel, handle and unsaved-text decision |
| Note actions, rename and move | `notes/mobile-note-actions.tsx` | Existing drag | Shared panel and handle, rename asks before discarding |
| Library trash question | `notes/mobile-library.tsx` | Existing drag | Requires an explicit choice |
| Note-action trash question | `notes/mobile-note-actions.tsx` | Existing drag | Requires an explicit choice |
| Focus task picker | `pomodoro/focus-picker.tsx` | Existing drag | Shared panel and handle |
| Note side panels | `notes/notes-workspace.tsx` | Existing drag | Shared drawer and handle |
| Chat history | `app/chat/chat-page-client.tsx` | Existing drag | Shared drawer and handle |
| Calendar tasks | `app/calendar/page.tsx` | Existing drag | Shared drawer and handle |
| Day agenda | `calendar/day-agenda-dialog.tsx` | Existing drag | Shared calendar panel and handle |
| New and edited tasks | `assignments/new-task-modal.tsx` | Existing drag | Shared calendar panel, handle and unsaved-text decision |
| Study blocks | `calendar/study-block-dialog.tsx` | Existing drag | Shared calendar panel, handle and unsaved-text decision |
| Study planner | `calendar/study-plan-dialog.tsx` | Existing drag | Shared calendar panel, handle and unsaved-text decision |
| Calendar subscription | `calendar/calendar-subscription-dialog.tsx` | Existing drag | Shared calendar panel and handle |
| Exams | `calendar/exam-dialog.tsx` | Existing drag | Shared panel, handle and unsaved-text decision |
| Coursework details and submission | `assignments/assignment-details.tsx` | Existing drag | Shared panel and handle, edited submission asks before closing |
| Course visibility | `course-visibility/course-visibility-manager.tsx` | Existing drag | Shared panel and handle |
| Study-map workspace and module panels, inspector and filters | `study-map/study-drawer.tsx` | Existing drag | Shared panel and handle, docked desktop panels stay docked |
| Welcome choices | `notes/first-login-welcome.tsx` | No drag | Shared panel, handle and existing Skip action |
| Tag editor | `notes/sidebar/tag-editor.tsx` | No drag | Shared modal sheet on phones, anchored editor on desktop |
| Card creation and editing | `notes/manual-note-cards.tsx` | No drag | Shared sheet and unsaved-text decision |
| Search | `search/global-search-modal.tsx` | No drag | Shared panel and handle, query input excluded |
| Note reference and submission note pickers | `editor/note-reference-picker.tsx` | No drag | Shared hook and handle, query input excluded |
| Diagram viewer | `lib/markdown/components/mermaid-viewer-dialog.tsx` | No drag | Shared panel and handle, panning and zoom controls excluded |
| Note preview | `notes/preview-modal.tsx` | No drag | Shared hook and handle |
| Note context actions | `notes/sidebar/note-context-menu.tsx` | No drag | Shared modal sheet on phones |
| New actions | `notes/sidebar/new-menu.tsx` | No drag | Shared popup adapter and handle |
| Library view options and introductory hint | `notes/sidebar/tree-view-menu.tsx` | No drag | Shared popup adapter or hook and handle |
| Tag-row actions and course scope | `notes/sidebar/tags-view.tsx` | No drag | Shared popup adapter and handle |
| Note inspector options | `notes/note-inspector-panel.tsx` | No drag | Shared popup adapter and handle |
| Side-panel tab actions | `notes/side-panel-tab.tsx` | No drag | Shared popup adapter and handle |
| Canvas import status | `canvas/canvas-import-indicator.tsx` | No drag | Shared popup adapter and handle |
| Chat course scope | `chat/course-scope-menu.tsx` | No drag | Shared popup adapter and handle |
| Calendar Add and options | `calendar/add-menu.tsx` | No drag | Shared popup adapter and handle |
| Assignment actions, view options and course picker | `assignments/task-menu.tsx`, `assignments/assignment-tracker.tsx` | No drag | Shared popup adapters and handles |
| Study-map navigation and module actions | `study-map/study-chrome.tsx`, `study-map/study-module-menu.tsx` | No drag | Shared popup adapter and handle |
| Study-map Show options | `study-map/study-flow-toolbar.tsx` | No drag | Shared popup adapter and handle |
| Study-map preview and link picker | `study-map/study-flow-overlays.tsx` | No drag | Shared hook and handle, map gestures excluded |
| Account deletion, note deletion, task deletion and permanent trash deletion | `settings/danger-section.tsx`, `notes/sidebar/sidebar-list.tsx`, `assignments/task-menu.tsx`, `notes/trash-page.tsx` | Explicit confirmation | No drag, existing Cancel and Escape remain |

Full-screen surfaces are outside this gesture: the public-site phone navigation, Focus view, native offline notes and native app updates. Browser and operating-system file, date, select and permission pickers keep their platform gestures. The Canvas institution selector, chat action confirmations, editor formatting controls and study-map toolbars are inline controls rather than sheets.

## Checks

- `npx vitest run src/__tests__/components/navigation --maxWorkers 1`
- `npx playwright test -c tests/sheets/playwright.config.ts`
- `npm run typecheck`
- `npm run i18n:audit`

The browser suite uses the production components in a local Vite fixture. It covers Chromium and WebKit at phone size, live dragging, focus return, popup reopening, content controls, short pulls, flicks, reduced motion, unsaved text, required answers, light and dark colours and keyboard dismissal. Chromium also receives real touch events through the browser input protocol.

The fixture does not connect to a database or any real notes. Device screen readers, Android hardware Back and a physical phone need separate device checks.
