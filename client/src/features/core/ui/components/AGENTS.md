# Shared UI component decision matrix

Obey the gate of the UI guide before you edit here. Its leaf,
[Developing UI](../../../../../../docs/for-agents-internal/ui-components/AGENTS.md),
maps each need to a part and to an in-repo usage. This file lists the kept
Memex composites and the direct replacements for deleted wrappers. Paths below
are relative to this directory.

A component here must have no coss equivalent and add real composite
behaviour, built from coss parts without visual overrides. Feature code must
not import Base UI or Floating UI directly; engine imports belong in the
designated shared layer. Shared components accept resolved `data:`/`blob:`
images, not remote URLs. Extend a suitable API narrowly; keep domain adapters
and layout-only wrappers local. Use `pnpm run ui:add` for registry
installation; follow the [coding standards](../../../../../../.agents/core/development/AGENTS.md#coding-standards) for new dependencies. A template fork needs approval. Logic in these
components follows the
[frontend logic rules](../../../../../../docs/for-agents-internal/frontend-logic/AGENTS.md).

## Kept composites

| Component                            | Responsibility                                                                                                                                                                                                                                                                                                                                                                     |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `../project-registry/overlay-button` | For mobile bars and floating buttons over scrolling content, use `GlassButton`/`GlassGroup` (`glass`) and `GlassSelectButton` (never bare outline/ghost or `MOBILE_GLASS_SURFACE_CLASS`). For media overlays, use `OverlayButton`/`OverlayBadge` (`overlay-button`).                                                                                                               |
| `../project-registry/drop-zone`      | `DropZone`: real button surface for file pickers and drag-and-drop targets (`default` and `square` sizes, drag-active highlight, and busy `loading` state).                                                                                                                                                                                                                        |
| `../project-registry/tile`           | `Tile`: soft muted rounded surface for landing feature tiles and callout panels (`default`, `compact` and `container` padding sizes; `container` follows the nearest `@container` instead of the viewport; `gap-6` when laid out as flex or grid).                                                                                                                                 |
| `../project-registry/feature-title`  | `FeatureTitle`: display heading (`h3`, `level` for another) for the pricing cards (`lg`) and the hosting tiles (`default`), larger than `CardTitle`; `lg` keeps the regular weight, `default` is `font-medium`. The capabilities tiles keep their own smaller heading.                                                                                                             |
| `../project-registry/warning-button` | `WarningButton`: the stock ghost Button on the warning color with black text, for an optional step that a page points out, such as an upgrade. It takes each Button prop except `variant`.                                                                                                                                                                                         |
| `overlay`                            | Behaviour bindings, portal resolution, registry/stack, focus restore and selection positioning; no visual facade.                                                                                                                                                                                                                                                                  |
| `overlay-dialog`                     | `OverlayDialog` binds a stock coss `DialogPopup` to a `useOverlay` dialog binding. On injected surfaces, its portal handlers stop press events during bubbling. It stays a centred card on phones, so use `responsive-dialog` for a dialog of the app. Lint restricts raw `DialogPrimitive.Popup` to the files that `.oxlintrc.json` turns `memex-ui/no-raw-dialog-popup` off for. |
| `confirmation-dialog`                | The only confirmation overlay. `request(description \| { title, description, confirmLabel }): Promise<boolean>`; fresh owner plugin, one mounted dialog; replacement, cancellation, dismissal and unmount resolve false. `ConfirmationDialogView` takes props (`open`, `pending`, `confirmDisabled`, `children`) for owners that keep their own state.                             |
| `responsive-dialog`                  | `Dialog` with `useResponsiveDialog`: coss dialog on desktop, `MobileBottomSheetPortal` on phones (no X close button in sheet or content — hide with `!isMobile`; close by swipe/backdrop). Lint blocks raw coss `Dialog`/`Drawer`/`DrawerPopup` (`scripts/checks/raw-dialog-exceptions.json` is person-only).                                                                      |
| `responsive-menu`                    | Stock coss menu on desktop and a bottom sheet on phones.                                                                                                                                                                                                                                                                                                                           |
| `responsive-select`                  | Stock coss select on desktop and a bottom sheet of options on phones.                                                                                                                                                                                                                                                                                                              |
| `responsive-toast-provider`          | Registry `StackedToastProvider` (the coss toast viewport with its text and action in one column) for one page: top centre on phones, bottom right elsewhere; an injected UI passes its portal container. Mount one per page; raise toasts with `toastManager`.                                                                                                                     |
| `responsive-list-menu`               | Adapts lists of actions to the responsive menu. Lists with embedded controls use a popover or the same action sheet.                                                                                                                                                                                                                                                               |
| `access-avatar-groups`               | Access-aware avatar groups.                                                                                                                                                                                                                                                                                                                                                        |
| `emoji-picker`                       | Searchable emoji selection; owns the `frimousse` integration.                                                                                                                                                                                                                                                                                                                      |
| `key-display`                        | Shortcut adaptation with coss Kbd parts.                                                                                                                                                                                                                                                                                                                                           |
| `resource-row`                       | Resource identity and action composition, on the project-registry `tree` part (`Tree`, `TreeItem`, `TreeItemExpander`, `TreeGroup`).                                                                                                                                                                                                                                               |
| `rules-designer`                     | Rule editing behaviour.                                                                                                                                                                                                                                                                                                                                                            |
| `supported-content-pills`            | `MultiSelectContentTypePills`: content-type selection.                                                                                                                                                                                                                                                                                                                             |
| `tag-picker-pill-list`               | Tag selection and removal.                                                                                                                                                                                                                                                                                                                                                         |
| `user-profile-identity`              | Resolved user identity and avatar composition.                                                                                                                                                                                                                                                                                                                                     |
| `icon.tsx`                           | Static glyph/asset adapter: `icon`/`filePath`, `size`, `originalImage`, `className`; actions belong on coss Button.                                                                                                                                                                                                                                                                |
| `keep-alive-activity`                | `KeepAliveActivity`: keeps a hidden panel mounted in React `Activity`, with its Logic classes and their state, until its owner unmounts it. Routes of the sidebar and the content of a kept bottom sheet use it.                                                                                                                                                                   |
| `theme-preference-switch`            | `ThemePreferenceSwitch`: light, dark or system theme as a segmented control.                                                                                                                                                                                                                                                                                                       |
| `lazy-tooltip`                       | `LazyTooltip`: mounts the coss Tooltip root and popup on the trigger's first hover or keyboard focus.                                                                                                                                                                                                                                                                              |
| `message-panel`                      | `MessagePanel`: icon, title, subtitle, primary and secondary action (label and action each) in the stock coss `Empty` composition, with an optional `compact` size. Use it for empty states, errors, upsells and other panels that stand in for content, instead of composing `Empty` parts by hand.                                                                               |

Presentational parts of former features, shared by several features:
`contextual-actions`, `context-sidebar`, `copy-button`, `date-time-picker`,
`feature-flag` (`useFeatureFlag`), `full-screen-overlay`, `inline-error-box`,
`lazy-emoji-picker` (loads `emoji-picker` on first use), `profile-card`,
`resource-picker`, `search-select-overlay`, `shared-composer`, `step-layout`
(the page of one setup step), `transcript-display` and `view-options-list`.

## Use the coss part directly

| Deleted wrapper or pattern                                       | Direct replacement                                                                                               |
| ---------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| ButtonComponent, RoundCloseButton                                | Button; name icon-only actions.                                                                                  |
| Text, Link, CodeBlock                                            | Semantic text/anchors with stock tokens; template registry code parts when available.                            |
| Card, Badge                                                      | Card, Badge.                                                                                                     |
| TextField, SearchInputBox, TextArea, FormField                   | Input/InputGroup, Textarea, Field/Fieldset/Form.                                                                 |
| Checkbox, ToggleSwitch, Radio                                    | Checkbox, Switch, RadioGroup.                                                                                    |
| Select, SearchDropdown                                           | Responsive select, Combobox; preserve typed values and owner Logic.                                              |
| SegmentedToggle, Tabs                                            | SegmentedControl/ToggleGroup for values; Tabs for panels.                                                        |
| Accordion, Collapsible, Table, Separator, Slider, Toolbar        | Corresponding coss parts.                                                                                        |
| LoadingIndicator, loading-skeleton, Progress                     | Spinner, Skeleton, Progress/Meter.                                                                               |
| Tooltip wrappers, PopoutBox                                      | `LazyTooltip` (controlled tooltips: coss Tooltip), Popover/PreviewCard.                                          |
| Dropdown, ListMenu                                               | Responsive menu for actions; Popover for mixed content.                                                          |
| FullScreenOverlay, action-sheet                                  | Dialog/Sheet/Drawer; non-visual registry lives in `client/src/features/global-ui-state/ui/full-screen-overlay/`. |
| ActionNotification, Alert                                        | Toast for transient announcements; Alert for persistent inline notices.                                          |
| SettingRow, ListItem, SectionHeader, EditorContainer, MediaFrame | Feature-local semantic layout composed with coss parts.                                                          |
| IconSurface, logos, rainbow/grid/fade/shimmer treatments         | Remove decorative treatments; use static assets or stock coss parts as needed.                                   |
| HighlightColorButton                                             | Coss control with user-chosen colour as data.                                                                    |

## Overlay boundaries

Render coss overlay parts directly with `useOverlay` from
`@/features/core/ui/components/overlay`. Overlays need no wrapper: the React
root provides the overlay environment through `OverlayEnvironmentProvider`, and
a portal into another document or shadow root uses
`createOverlayEnvironmentPortal`. `OverlayEnvironment` is a compatibility
wrapper that renders its children at once; do not add new uses. Follow the
[presentational UI guide](../../../../../../docs/for-agents-internal/writing-presentational-ui.mdx#owned-and-injected-surfaces)
for portal resolution, registry/stack and focus restoration. Import `Placement`
and `VirtualAnchor` from `overlay`; only `overlay/selection-position.ts` imports
`@floating-ui/dom` for selections. Injected surfaces use `modal={false}` and
never inert or scroll-lock the host page. Keep accessible names, keyboard
behaviour, focus rings, testids and action semantics; never nest buttons.

Tooltips use `LazyTooltip` from `lazy-tooltip`, not the coss Tooltip parts. It
takes the `TooltipTrigger` props (`render`, `delay`, `disabled`, ...), the popup
as `content`, and `placement`/`offset` like `useOverlay` (`side`, `align`,
`sideOffset` override them). Until the first mouse or pen hover or keyboard
focus it renders only the trigger, a detached Base UI trigger, so the element
never remounts; touch never arms it. Add no `TooltipProvider` per tooltip:
`OverlayEnvironmentProvider` holds one delay group per root and portal. Only a
controlled or programmatically opened tooltip (`open`, `onOpenChange`,
`actionsRef`) keeps the coss parts, which mount at once.

To dismiss an overlay on a click on its own backdrop element, spread
`overlay.backdropProps` from `useOverlay` on that element
(`<div data-memex-overlay="true" {...overlay.backdropProps}>`). It dismisses
only when both the pointer-down and the click land on the backdrop itself, so a
drag that starts in the popup and ends on the backdrop keeps it open; dismissal
goes through `onClose`, `shouldClose` and the stack like Escape. For a
conditional dismissal spread `cond ? overlay.backdropProps : {}`; to also stop
the click, call `overlay.backdropProps.onClick(event)` in your own `onClick`.
Do not keep a per-component pointer-down ref or Logic field for this.

## New shared work

Search existing implementations first. Keep feature-specific composition local.
Add shared composites only under the rule above; update this matrix and `/components`
for public API changes. The `/components` gallery files under
`client/src/features/component-library/` are template-owned: add a Memex
part's example as a section next to the part (for example
`lazy-tooltip/examples.tsx`) and pass it in `sections` from
`client/touchpoints/web/component-library-page.tsx`. Mobile native UI uses NativeWind with the same tokens
imported from `client/src/features/core/ui/coss.css`. Keep minimal native
primitives only for repeating patterns in `client/touchpoints/mobile/src/features/core/ui/`.
