# Developing UI

For every UI change: components, styling, layouts, pages, lists, dialogs, forms,
theme tokens, any `.tsx` or `.css` file in `client/`.

## Gate

Before the first edit, open the matching [pattern](../../agents/ui-patterns.md), its gallery example and a product sibling. Capture the existing states.

1. Find the part for your need in [Find the part](#find-the-part) below. Open
   the in-repo usage that it names and copy that wiring. When nothing in the
   table fits, follow the lookup order in
   [`docs/agents/ui-components.md`](../../agents/ui-components.md#lookup-order).
2. Use the real component with its stock props, variants and sub-parts, inside
   its own root (for example `ComboboxItem` inside `Combobox`). Never copy a
   component's class strings onto plain elements, and never hand-build a
   control that a part supplies (option rows, comboboxes, menus, tabs,
   dialogs). Look-alike markup loses the part's keyboard, focus and
   accessibility behaviour.
3. Use layout classes only on shared parts. Never edit generated sources.
   For project-owned extensions follow the [approval policy](../../../.agents/memex/development/rules.md#approval-policy)
   and the component matrix. Preserve existing callers and defaults.
4. Use only stock tokens: no new colour, size, radius, shadow, spacing,
   bracket value, CSS file or CSS-in-JS.
5. When no part fits, follow the approval policy. Do not approximate.
6. Presentation state and handlers belong in UI Logic: no `useState` in
   components. The [frontend logic gate](../frontend-logic/AGENTS.md#gate)
   applies to every component.
7. Update optimistically wherever possible: change UI state first, run the
   work in `executeTask`, and on failure correct only the affected state
   ([optimistic UI](../../agents/optimistic-ui.md)). Every async operation
   reports its failure to the error system and shows it to the user at the
   place of the change, so no failure goes unnoticed by us or the user
   ([frontend logic gate](../frontend-logic/AGENTS.md#gate), rule 7).
8. Confirm each change visually while you work: open each changed state in the
   running app at 390 px and at desktop width, in the light and the dark
   theme. Compare a phone overlay with an existing overlay of the same kind:
   corners, handle, swipe to close and the dimmed surface behind it. The phone
   layout needs a touch device, so turn on touch emulation; a narrow window
   alone shows the desktop parts. Use [ui-performance-checklist](../../../.agents/skills/ui-performance-checklist/SKILL.md)
   in build mode and [ui-e2e](../../../.agents/skills/ui-e2e/README.md) for
   changed workflows, in core and on instances.

Before you say that the UI work is done, run the checklist in
"Before you say that the work is done" of the
[`ui-design` guide](../../../.agents/core/development/ui-design.md). Where that
template guide differs from Memex:

- Follow [Before handoff](../../agents/ui-patterns.md#before-handoff) for
  both guides. Use the running app with touch emulation and compare the
  gallery, sibling and changed states. Commit locally in the change worktree when independent review requires it.
- Capture list and grid view, plus the failure state, of every changed card
  state, with a base capture of the same state.
- New UI and substantial changes require independent review before handoff,
  even without a PR. The linked instructions define the cosmetic exception.
- The Memex chat reference is `/components#pattern-chat`. Use the product
  timeline and composer. The template's stock chat directory is absent here.

## Find the part

Paths start at `client/src/`. Parts come from
`@/features/core/ui/coss/<part>`; kept composites from
`@/features/core/ui/components/<name>`. `/components` shows every part.

| Need                                         | Use                                                                                                                                                 | Copy the wiring from                                                                                 |
| -------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Searchable list that stays open (pick, jump) | `Autocomplete inline` with `AutocompleteInput`, `AutocompleteList`, `AutocompleteItem`, `AutocompleteEmpty`                                         | `features/settings/ui/shell.tsx`                                                                     |
| Searchable multi-select list that stays open | `Combobox multiple inline` with `ComboboxInput`, `ComboboxList`, `ComboboxItem`, `ComboboxEmpty`                                                    | `features/search/ui/search-filter-sidebar/index.tsx`, "Domains" list                                 |
| Searchable pick in a popup                   | `Combobox` with `ComboboxInput`, `ComboboxPopup`, `ComboboxList`, `ComboboxItem`                                                                    | No in-repo usage yet; see `/components`                                                              |
| Multi-select shown as chips                  | `Combobox multiple` with `ComboboxChips`, `ComboboxChip`, `ComboboxChipsInput`                                                                      | `features/core/ui/coss/combobox.tsx` (`ComboboxChips` and `ComboboxChipsInput`)                      |
| Command palette, searchable actions          | `Command` or `CommandDialog` (built on Autocomplete)                                                                                                | No in-repo usage yet                                                                                 |
| Single choice from a fixed list              | `responsive-select` (`Select`, `SelectTrigger`, `SelectValue`, `SelectPopup`, `SelectItem`) with `useResponsiveOverlay`; a bottom sheet on phones   | `features/settings/ui/pages/ai.tsx` (`<SelectPopup`)                                                 |
| One of a few values in a row                 | `SegmentedControl`, or `ToggleGroup`                                                                                                                | `features/sharing/ui/chat-thread-share-modal.tsx`; `features/search/ui/search-container/index.tsx`   |
| Action menu rows                             | `responsive-menu` (`Menu`, `MenuTrigger`, `MenuPopup`, `MenuItem`) with `useResponsiveOverlay`; a bottom sheet on phones                            | `features/media-transcription/ui/video-action-menu/index.tsx`                                        |
| Right-click menu                             | `ContextMenu`                                                                                                                                       | No in-repo usage yet                                                                                 |
| Dialog, with or without a header             | `responsive-dialog` with `useResponsiveDialog`: `Dialog`, `DialogPopup`, `DialogHeader`, `DialogPanel`, `DialogFooter`; a bottom sheet on phones    | `features/self-hosting/ui/ai-search-setup/dialog.tsx`                                                |
| Side sheet                                   | `Sheet` with `SheetPopup`, `SheetHeader`                                                                                                            | `features/content-entity-actions/ui/overlays.tsx`                                                    |
| Bottom sheet for another phone surface       | `MobileBottomSheetPortal` from `features/mobile-bottom-sheet`, not the coss `Drawer`                                                                | `features/dashboard/ui/dashboard-mobile-sheet.tsx`                                                   |
| Confirmation before an action                | `confirmation-dialog` (`request(message): Promise<boolean>`)                                                                                        | `features/sharing/ui/shared-resource-page.tsx`                                                       |
| Anchored popup with mixed content            | `Popover` with `PopoverPopup`                                                                                                                       | `features/filter-rules/ui/source-selector.tsx`                                                       |
| Hover preview                                | `PreviewCard`                                                                                                                                       | `features/core/ui/components/user-profile-identity/index.tsx`                                        |
| Tooltip                                      | `lazy-tooltip` (`LazyTooltip`)                                                                                                                      | `features/core/ui/components/lazy-tooltip/examples.tsx`                                              |
| Section or card frame                        | `Card` with `CardHeader`, `CardTitle`, `CardPanel`                                                                                                  | `features/search/ui/content-types/twitter-profile-claim-card.tsx`                                    |
| Framed group of panels                       | `Frame` with `FrameHeader`, `FramePanel`                                                                                                            | No in-repo usage yet                                                                                 |
| Form field with label, description and error | `Form` with `Field`, `FieldLabel`, `FieldDescription`, `FieldError`                                                                                 | Forms · `features/component-library/ui/form-examples.tsx` · `features/settings/ui/pages/account.tsx` |
| Settings row with a switch and a description | `CardFrameHeader` with `CardFrameTitle`, `CardFrameDescription`, `CardFrameAction` and a named `Switch`                                             | `features/settings/ui/pages/appearance.tsx` (Hide scrollbars)                                        |
| Text input with an icon or a button          | `InputGroup` with `InputGroupAddon`, `InputGroupInput`                                                                                              | `features/settings/ui/pages/in-page.tsx` (`<InputGroup`)                                             |
| Tabs with panels                             | `Tabs` with `TabsList`, `TabsTab`, `TabsPanel`                                                                                                      | `features/skills/ui/index.tsx` (`<TabsList`)                                                         |
| Transient notice                             | `toastManager.add` from `toast`                                                                                                                     | `features/component-library/ui/component-library-page.tsx`                                           |
| Persistent inline notice                     | `Alert` with `AlertTitle`, `AlertDescription`, `AlertAction`                                                                                        | `features/self-hosting/ui/server-update-notice.tsx`                                                  |
| Empty state                                  | `MessagePanel` with a title and optional subtitle and actions                                                                                       | `features/component-library/ui/message-panel-examples.tsx`                                           |
| Collapsible sections                         | `Accordion` with `AccordionItem`, `AccordionTrigger`, `AccordionPanel`; or `Collapsible`                                                            | `features/search/ui/search-filter-sidebar/index.tsx`                                                 |
| Data table                                   | `Table` with `TableHeader`, `TableRow`, `TableCell`                                                                                                 | `features/settings/ui/pages/billing.tsx`                                                             |
| Chart (grouped bars, lines over time)        | `BarChart`, `RangeLineChart` from `project-registry/chart/chart`                                                                                    | `features/settings/ui/pages/activity.tsx`                                                            |
| Sidebar navigation                           | `Sidebar` with `SidebarMenu`, `SidebarMenuButton`                                                                                                   | `features/settings/ui/index.tsx`                                                                     |
| Mobile glass bars / floating buttons         | `GlassButton` and `GlassGroup` from `project-registry/overlay-button/glass`, `GlassSelectButton` from `glass-select-button` (no bare outline/ghost) | `features/core/ui/components/responsive-select/examples.tsx`                                         |
| Controls and labels over media               | `OverlayButton`, `OverlayBadge` from `project-registry/overlay-button/overlay-button`                                                               | `features/search/ui/result-cards/index.tsx`                                                          |
| Status pill over media                       | `OverlayBadge isOverMedia` from `project-registry/overlay-button/overlay-button`; never a colour or glass class on a `Badge`                        | `features/search/ui/result-cards/index.tsx`                                                          |
| Nested rows (tree)                           | `Tree`, `TreeItem`, `TreeItemExpander` from `project-registry/tree/tree`                                                                            | `features/core/ui/components/resource-row/index.tsx`                                                 |
| File drop area (click or drag and drop)      | `DropZone` from `project-registry/drop-zone/drop-zone`                                                                                              | `features/tools/ui/components/pdf-tool-landing.tsx`                                                  |
| Landing tile, callout, and their headings    | `Tile` from `project-registry/tile/tile` (`default`, `compact`, `container`); `FeatureTitle` from `project-registry/feature-title/feature-title`    | `landing-page/ui/capabilities.tsx` (Tile), `entitlements/ui/website-pricing.tsx` (FeatureTitle)      |
| Optional step to point out (upgrade)         | `WarningButton` from `project-registry/warning-button/warning-button`                                                                               | `features/self-hosting/ui/self-hosted-setup/index.tsx`                                               |
| Resource row (identity and actions)          | `resource-row`                                                                                                                                      | `features/search/ui/search-filter-sidebar/index.tsx`                                                 |
| Tag selection                                | `tag-picker-pill-list`                                                                                                                              | `features/core/ui/components/tag-picker-pill-list/index.tsx`                                         |
| Shortcut display                             | `key-display` (coss `Kbd`)                                                                                                                          | `features/core/ui/components/key-display/index.tsx`                                                  |
| Busy action, loading                         | `Button loading`; `Spinner`; `Skeleton`                                                                                                             | Template rule in `docs/agents/ui-components.md#pages-and-checks`                                     |

The [component matrix](../../../client/src/features/core/ui/components/AGENTS.md)
lists every kept Memex composite and the coss part that replaces each deleted
wrapper. Update this table and the matrix when you add a shared part or the
first usage of a part.

## Theme, components and styles

Memex uses the boilerplate's UI setup.
[`docs/agents/ui-components.md`](../../agents/ui-components.md) is the source
for each rule below; read its section before you work in that area.

- **Component layers** (paths under `client/src/features/core/ui/`):
  `coss/` is generated CLI output; `registry/` holds template parts;
  `project-registry/` and `components/` hold Memex parts; `vendor/` holds
  copied source. Never edit `coss/`, `registry/` or `vendor/` by hand. Add a
  coss part or a registry item only with `pnpm run ui:add` and the applicable
  approvals ([Add a part](../../agents/ui-components.md#add-a-part),
  [Generated source](../../agents/ui-components.md#generated-source)).
- **Theme files**: `coss.css` holds the generated light and dark tokens;
  `template.css` the fonts and the breakpoints (`md` is 800 px);
  `project.css` the Memex additions, which are only structural rules such as
  the shadow-root host reset; `theme.css` imports them in that order and
  `app.css` loads it. Do not add a rule that styles one part, a second palette
  or a token unless the person asks
  ([Theme](../../agents/ui-components.md#theme)). Dark mode comes from the
  `dark` class that the ThemeProvider sets.
- **Styles**: Tailwind utility classes only, merged with `cn()` from
  `coss/lib/utils`. Own markup takes the token and the class that coss uses
  for the same role from [`ui-style-guide.md`](../../agents/ui-style-guide.md).
  No bracket values; gap, space and padding use the small scale (0 to 4, 6, 8)
  or a named spacing token. A computed value goes in `style` only as a CSS
  variable that a Tailwind class reads. Write each class as a complete literal
  in the file that renders it: a class gets a rule only when its literal sits in
  a source file bundled with that code, so no fragment-built class names
  ([How utility classes ship](../writing-presentational-ui.mdx#how-utility-classes-ship)).
  Inside a card, use space, a heading or
  a separator, not another card. Icons come from Lucide
  ([Pages and checks](../../agents/ui-components.md#pages-and-checks)).

## Read when it applies

- Any UI work: [`docs/agents/ui-components.md`](../../agents/ui-components.md)
  (template rules: foundation, lookup order, forms, rows, focus, page checks)
  and, for own markup that coss does not supply, the tokens and classes for its
  role in [`docs/agents/ui-style-guide.md`](../../agents/ui-style-guide.md).
- Folder layout, theme tokens, overlays (`useOverlay`), injected surfaces,
  shadow roots, images and mobile native UI:
  [Writing presentational UI](../writing-presentational-ui.mdx).
- A kept composite, a deleted wrapper, tooltips, backdrop dismissal or a new
  shared part: the [component matrix](../../../client/src/features/core/ui/components/AGENTS.md).
- An action that changes data: [optimistic UI](../../agents/optimistic-ui.md).
- Images: only `data:` and `blob:` URLs render directly; every other URL goes
  through image-support
  ([`client/src/features/image-support/AGENTS.md`](../../../client/src/features/image-support/AGENTS.md)).
