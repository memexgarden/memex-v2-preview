# Dashboard Agent Notes

This file applies to `client/src/features/dashboard/` and documents the dashboard
route/event architecture. It supplements the repo-level `AGENTS.md`.

## Purpose

The dashboard is the canonical renderer for dashboard routes in both the web app
and the in-page sidebar display mode. The in-page sidebar shell may host
`<Dashboard context="sidebar" />`, but route behavior belongs to the dashboard.

Keep these boundaries intact:

- The dashboard owns route state, route rendering, editor command handling, and
  dashboard overlays.
- The sidebar shell owns only shell concerns: hotkeys, ribbon/hover state,
  side-by-side shell state, saving the page, tag picker display, and translating
  content-script events into dashboard events.
- `context="sidebar"` is a display mode, not a second dashboard
  implementation.

## Route Model

Dashboard routes are declared in `event-router.ts` as `DashboardRoute`:

- `search`
- `agent-chat` (the event router also accepts the legacy input `ai-chat`)
- `notes`
- `transcript`
- `settings`

The dashboard should treat route changes from the UI and from events as the same
product action. Internal UI controls may call dashboard state handlers directly.
External callers should emit canonical dashboard events through the shared event
bus.

In sidebar context, routes are lazy-mounted into the dashboard route stack. Once
a route has mounted, it should stay mounted so progress is preserved when the
user switches routes. `KeepAliveActivity` hides inactive routes with React `Activity`
and preserves their state.

When adding a new route:

- Add it to `DashboardRoute` in `event-router.ts`.
- Add normalization for the event payload in `event-router.ts`.
- Add state/render handling in `ui/dashboard-logic.ts` and/or `index.tsx`.
- Make it lazy-mount through the same route stack as existing sidebar routes.
- Do not add one-off sidebar rendering for the route.
- Add tests for the router normalization and the route state/render behavior.

## Event Router

`event-router.ts` is the dashboard compatibility layer for source-agnostic
dashboard commands. It receives global UI events and normalizes them into
`DashboardEventCommand` values. `DashboardEventRoutingLogic` builds the handler
map from the dashboard's inputs and dependencies and dispatches the commands.

Supported command categories:

- `openRoute`: switch to a dashboard route and pass route-specific seed data.
- `navigateBack`: handle a back request from the notes route.
- `showNotes`: open notes for a content entity.
- `addMention`: route a mention insertion request to AI chat or notes.
- `executeEditorCommand`: run a typed editor operation against an editor target.
- `viewNote`: find and open the note related to a selector.
- `deleteNotesForSelector`: find and delete notes related to a selector.

The router must stay source-agnostic. Do not encode assumptions such as
"sidebar request", "content script request", or "dashboard request" into router
types or handler names. Events may come from the in-page sidebar shell, the
dashboard itself, search result cards, content viewer tools, or future callers.

When extending events:

- Prefer canonical event names and payloads that describe the requested dashboard
  action.
- Keep event normalization pure and narrow: validate shape, coerce optional
  fields, and return commands.
- Do not perform route state updates or editor mutations inside `event-router.ts`.
- Do not add backwards-compatible shims unless explicitly requested for a
  migration.
- Avoid `as unknown as SomeType`; define a proper request type or a narrow
  parser instead.

## Editor Commands

Editor mutations are routed through typed command requests rather than being
implemented in sidebar code. Use `editor-command-types.ts` and
`executeEditorCommand` for editor operations such as inserting references,
appending HTML, focusing, confirming edits, or clearing content.

New editor behavior should be modeled as a typed `EditorOperation` and handled
centrally by the dashboard command executor. Do not reintroduce editor focus,
editor bootstrapping, or mention insertion logic into the in-page sidebar shell.

## Sidebar Display Mode

`context="sidebar"` may change presentation only where explicitly needed:

- dashboard sizing inside the sidebar container
- action bar placement on the right
- right-side border styling
- filter/history overlays opening leftward from the right action bar
- sidebar-only in-page action icons
- route presentation needed for the narrow sidebar surface

`DashboardActionBar` route buttons must remain context-agnostic. Search and Ask
should use the same `onSelectMode` callbacks in every context. The action bar
must not know sidebar route stacking details or emit dashboard events for its own
internal route controls.

## Sidebar Route Presentation

In sidebar context, routes that would otherwise be shown as dashboard overlays
may be presented as full dashboard routes. They should participate in the same
lazy route stack as search and AI chat so switching routes preserves progress.

Do not add one-off route renderers to the sidebar shell. The shell should pass
events into the dashboard, and the dashboard should decide how to present each
route for the active display context.

## Testing

At minimum, add or update tests for:

- event normalization in `event-router.ts`
- dashboard handler/state behavior in `ui/dashboard-logic.ts` or `index.tsx`
- sidebar context route stacking when the change affects lazy mounting,
  preservation, or hidden-route behavior
- action bar behavior when adding or changing icons/callbacks

Prefer narrow tests for the behavior being
added. Do not add broad test harness runs or unrelated test rewrites to cover a
small router change.

## Validation

For TypeScript/runtime changes in this folder, default to targeted checks first,
then the relevant repo checks required by the root `AGENTS.md`. If the user
explicitly asks not to run checks/tests, say that validation was skipped in the
handoff.
