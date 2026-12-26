# UI components

Browse `/components` in development. Production excludes the gallery route and
examples. Import stock coss parts directly from defining files. Preserve props,
variants and sizes. Avoid pass-through wrappers. Product behavior belongs in UI
Logic.

## Foundation

Use only Base UI primitives, including registry dependencies. Use only Tailwind
utilities for layout and styling. Keep CSS in [theme files](#theme) for tokens,
base rules and shared page classes. No component CSS, modules or CSS-in-JS. Pass
computed values through inline CSS variables read by utilities.

Write complete class literals in the rendering chunk or its entry. Select
literals from a map. Keep component-specific rules out of theme CSS. Match
[coss roles and classes](ui-style-guide.md) for colors, typography, dimensions,
spacing, radius, shadows, icons and interaction states. If outside styling
conflicts, keep only licensed, unchanged logic and build with coss.

## Lookup order

1. [Stock coss parts](https://coss.com/ui), including props and variants.
2. [Particles](https://coss.com/ui/particles) named `@coss/p-<part>-<n>`.
3. Base UI shadcn [components](https://ui.shadcn.com/docs/components),
   [blocks](https://ui.shadcn.com/blocks) or
   [charts](https://ui.shadcn.com/charts).
4. Template core, then project, then local parts.

Copy particles from `https://coss.com/ui/r/p-<name>.json` into pages. Keep
structure and classes. Adapt text, data, handlers and router links. Use existing
Logic. Omit Next.js and demo state. Keep particles out of `coss/`. Install
shadcn parts through `ui:add` and wrap the unchanged source in a coss-styled
registry part.

## Add a part

Inspect registry JSON and package requirements. Never run `shadcn add` directly.
Pass one or more names per registry.

```sh
pnpm run ui:add @coss/chat
pnpm run ui:add @audiocn/use-visibility
pnpm run ui:add @shadcn/chart
```

`ui:add` checks all registry dependencies before writing. For missing packages,
it reports the names and stops without writing files. Get approval, pin them in
`client/package.json` and retry. It never installs packages. Projects retain
deduplicated lists in `scripts/coss-components.project.json` and
`scripts/vendor-components.project.json`, created on first use and preserved by
sync. The template lacks `template-version.json` and omits `.project` from list
names.

A project leaves out a coss item of the template with `"!<name>"` in
`scripts/coss-components.project.json`, for example `["!chat"]`. Delete its
files after a person adds them to `ownPaths`. The checks and installers then
skip the item and its packages. `ui:add` of the item ends the omission.

`client/components.json` registers coss and audiocn. Never register built-in
`@shadcn` explicitly. The installer pins Base UI base-mira, keeps generated
shadcn code, including block pages and data, inside `vendor/shadcn/` and treats
block pages as components so Vite includes them.

## Composition inputs

Use shared parts under `core/ui/registry/`.

- Use `fold/retained-fold-panel.tsx` for changing content heights. Control
  `RetainedFoldPanel` with `open`, a button `trigger` and `onOpenChange` or
  external controls. It opens at natural height and retains mounted children and
  width after first expansion. Use a stock panel when folded children must
  unmount.
- Use `MessagePanel` from `message-panel/message-panel.tsx` for empty states,
  errors, offers and other panels that stand in for content. Keep the primary
  and secondary buttons side by side. Long identifiers can wrap anywhere. Supply
  `title` and optionally `icon`, wrapping `subtitle`, `primaryAction` (default),
  `secondaryAction` (outline), `children` below actions and `className`. Actions
  take `{ label, onClick, loading?, disabled? }`. Use `size="compact"` in lists
  or side panels.
- `QrCode` from `qr-code/qr-code.tsx` uses `uqr` with `value`, accessible
  `label` and `className`. Preserve black-on-white SVG and four-module margins
  in both themes for phone cameras.
- For `ErrorHistory`, see [error tracking](error-tracking.md#sidebar-and-list).

Edit `routes.tsx` for routes, signed-in layout and session protection. App types
and live/test setup are editable. Keep gallery examples and Logic shared.
`ComponentLibraryPage` shows coss, template parts, then project `sections`. Omit
`header` for the default or pass `null` for layout headers.

### Audio

`audio/` combines unchanged audiocn logic with coss controls.

- `Waveform` accepts levels, position and optional marks. `LiveWaveform` takes a
  level callback or a frame source. It uses the frame source history for the
  first paint. Painting stops when paused or offscreen except for theme changes.
  Reduced motion limits updates to four per second.
- Both retain `min-w-0`. Add `flex-1` to fill a row. Allow at most one bar per 4
  px. Live bars show the latest 50 ms samples up to five seconds, repeating the
  last level for missed samples. Empty displays show a 1 px border-color
  baseline.
- `AudioPlayer` requires external playback, seeking and milliseconds. It opens
  no microphone or media element. Use the audiocn player hook in an audio
  Service or approved registry integration. Use `timeLabel` to supply a React
  node for the visible time. Screen readers hear seconds from zero even with
  custom content. Identify alternate scales in `label`. At 390 px, labels over
  about 80 px wrap. Unavailable audio shows only the baseline and "Audio
  unavailable".

### Dialogs

Import product dialogs from
`core/ui/registry/responsive-dialog/responsive-dialog.tsx`. Below `md` the coss
dialog becomes a bottom drawer with a handle, rounded top and no X. Swipe down
or tap outside to close. Include `DialogClose` for screen readers.

```tsx
<Dialog>
  <DialogTrigger render={<Button />}>Edit name</DialogTrigger>
  <DialogPopup>
    <DialogHeader>
      <DialogTitle>Edit name</DialogTitle>
    </DialogHeader>
    <Form className="contents" onSubmit={save}>
      <DialogPanel>{fields}</DialogPanel>
      <DialogFooter>
        <DialogClose render={<Button variant="ghost" />}>Cancel</DialogClose>
        <Button type="submit">Save</Button>
      </DialogFooter>
    </Form>
  </DialogPopup>
</Dialog>
```

Only `DialogPanel` scrolls. Open dialogs retain layout and text on resize.
Sheets ignore maximum width. Set `initialFocus` to an owned action ref. Avoid
generated markup selectors. Only shared parts and the gallery import stock
dialogs, `Drawer` and `DrawerPopup`. See
[project lint](sync.md#lint-rules-of-a-project) for `stack/responsive-dialog`.

## Generated source

Keep these directories under `client/src/features/core/ui/`.

- Keep generated `coss/` and MIT license intact. List exact template-generated
  paths under `templateOwned` in `scripts/template-paths.json`. Keep project
  lists project-owned. Never claim base files through `ownPaths`, except the
  deleted files of a [coss item that a project leaves out](#add-a-part).
- Leave `core/` empty. Sync preserves project `components/`.
- List shared composites, styled shadcn parts and approved forks in root
  `registry.json` for template `registry/` or `registry.project.json` for
  `project-registry/`. Create both project paths on first use. Sync preserves
  them. Move legacy project entries and source together. The template-owned
  files check flags project entries left in `registry.json`. Keep names unique
  across lists and files within their folders. Show both in the gallery. Run
  `pnpm run check:registry`. A project leaves out a template item only when
  `ownPaths` names all its files and none exists. The check prints each omitted
  item and rejects other missing files.
- Preserve project-owned `vendor/<registry>/` and its upstream `LICENSE` files.
  Pages import registry wrappers only. Install only audiocn hooks and libraries.
  Discard vendor themes. `pnpm run check:vendor` compares exact upstream files
  and licenses, rejecting missing, changed or extra files. It reads the live
  registry, so an upstream change fails it until `install-vendor.ts` runs. Sync
  does not refresh these files in a project.
- A project whose coss parts differ takes over `docs/agents/ui-style-guide.md`
  through `ownPaths` and runs `pnpm run ui:style-guide` after each change of
  its parts.

Never edit or format generated source. Formatting skips vendor source. Only
generated files skip lint and size checks. Typecheck covers them. Only frontend
disables `exactOptionalPropertyTypes` for stock props.

Restore listed source with `pnpm exec node scripts/install-coss.ts` or
`pnpm exec node scripts/install-vendor.ts`. Neither adds names. Generation
isolates aliases in a temporary workspace, checks packages and reads dry-run
source and CSS. The CLI needs explicit `@coss` because it lacks a preset.
Installers verify licenses by SHA-256.

## Theme

`app.css` loads `theme.css`, which declares layer order and imports these files
in order.

1. Generated `coss.css` with theme colors and base and component rules. Preserve
   Vite's Tailwind Preflight, `source(none)` and tw-animate-css. Installation
   and byte checks move animation and font variables from `.theme` to `@theme`
   without changing values or keyframes.
2. `template.css` with local Fontsource Inter Variable and Geist Mono Variable
   (`@fontsource-variable/geist-mono`) replacing Next fonts. `check:coss-css`
   verifies all seven coss breakpoints including `md` at 800 px.
3. Project-owned `project.css`, which sync preserves.

Keep utilities separate. `client/build/chunk-utilities.ts` includes static
imports in entry sheets and only missing utilities in lazy sheets. Preserve
layer order for state and responsive precedence. Development includes all source
utilities and can mask missing production classes.

Use `cn` from `coss/lib/utils.ts`. Reserve layout tokens for page widths and
heading line heights. `BrowserColorSchemeService` applies `.dark` before React
and respects `data-theme`. The template sets native `color-scheme`.

## Pages and checks

- Compose the coss sidebar in `routes.tsx`. `ProtectedLayout` provides width and
  padding inside `SidebarInset`. Auth centers `p-card-2`. Public pages, session
  states and fallback use `.ui-page-content`. Each layout supplies the content
  frame once. The public class also supplies the h1 style.
- Align sibling edges. Use one native h1 then h2. Avoid new headings during
  conversions, custom `data-slot` names and direct Base UI imports. Use Lucide
  icons. Preserve destinations, new-tab indicators, keyboard access, names and
  focus.
- Use flex or grid. Avoid nested spacer cards and bracket values, including
  variants. For gaps, space and padding use 0 through 4 in half steps, 6, 8 or
  `--spacing-<name>` tokens defined in `@theme`.
- Follow `p-form-1` with Form errors, vertical Field, name and FieldError. Logic
  maps field errors. Base UI connects identifiers, labels, descriptions, invalid
  state and errors. Style layout on Form itself. Put single submits directly
  inside and group multiple actions in `flex gap-2`.
- Copy `p-checkbox-3`, `p-radio-group-2` and described settings `p-switch-3`.
  Use CardTitle for sibling sections and CardHeader with CardTitle for auth
  results. Place AlertAction after AlertDescription per `p-alert-3`.
- Mount one StackedToastProvider (registry part `stacked-toast-provider`) and one
  TooltipProvider around AppRoutes in `main.tsx`. It is the coss toast viewport
  with title, description and action in one column; raise toasts with the stock
  `toastManager`. Preserve toast timeout and `wrap-anywhere` in `portalProps`
  for long titles.
- Use Button `loading` even through render props. Keep text and set `aria-label`
  with action and visible counts or state to avoid spinner text. Omit extra
  spinners and `aria-busy`. Sidebar buttons use ghost and `justify-start`.
  Icon-only entries need a tooltip with the name and an `aria-label` with the
  name and state.
- After removal focus the equivalent next control, then previous, then empty
  state. On failure restore focus only if it stayed there.

`pnpm run check:coss` requires live registries. It checks both lists, complete
generated source, CSS and license hash. It rejects missing, changed and extra
files and ignores only a leading `use client`. Inspect particles, project CSS,
fonts, behavior and appearance with app tests, browser tests and `ui:screens` at
both widths and themes. Use an `element` screen with its measured numbers for
a change to one part, and `scale: 1` only for 1 px lines, near colours or small
text.

## Chat and drag and drop

Import `coss/chat/` for messages and typing. The gallery shows incoming and
outgoing messages and the typing indicator. Motion is pinned in
`client/package.json`. Get approval for react-markdown and remark-gfm.

For vertical sorting use `registry/sortable/sortable-list.tsx` with `items`,
stable unique `getId`, handle and announcement `getLabel`, `renderItem`,
`onReorder` and optional list `label`. UI Logic owns the reordered array. A
ghost icon Button handles mouse, pen and touch through one pointer sensor. It
starts pointer drag after six pixels and blocks touch scroll only there. A solid
overlay follows the pointer above a faded placeholder. Space lifts or drops,
arrows move and Escape cancels.

For other layouts follow shadcn dashboard-01 with dnd-kit `DndContext`, sensors,
`SortableContext`, `useSortable` and handles. Avoid custom pointer logic. Keep
four exact pins, React JSX aliases for legacy global types and dependency
declaration checks.
