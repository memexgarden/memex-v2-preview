# Memex UI patterns

Before editing, choose the row for the job. Open the example in the running
`/components#patterns` gallery and its [source](../../client/touchpoints/web/component-patterns.tsx).
Search for the fragment ID in the source. When changing a pattern, open its
fragment directly and verify the example scrolls into view after mounting.
Compare one product surface that has the same job and density. Record the pattern, sibling and affected states.
Follow [the component lookup](../for-agents-internal/ui-components/AGENTS.md#find-the-part)
for individual parts. Add a reusable composition to this index and the Memex
gallery in the same change.

## Find a composition

| Job and gallery fragment                            | Structure and reason                                                                                                                                                                                                                                                                                    | Check in the running app                                                                                                                          |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| Page header · `#pattern-page`                       | One page `h1`, a muted subtitle when it adds information, then the action. The route owns the column width and padding.                                                                                                                                                                                 | A long heading can wrap and the action moves below it.                                                                                            |
| Setting · `#pattern-settings`                       | [Appearance](../../client/src/features/settings/ui/pages/appearance.tsx) uses `CardFrameTitle`, `CardFrameDescription` and `CardFrameAction` in one header. Name the switch.                                                                                                                            | Check the description alongside the switch at phone width. Keep static settings descriptions within 200 characters.                               |
| Form · `#pattern-form`                              | [Form](../../client/src/features/component-library/ui/form-examples.tsx) groups each label, input, hint and error inside one vertical `Field`. Put `gap-4` on `Form`. Keep actions together.                                                                                                            | Submit with an invalid email. The error belongs to that input and the action stays clear. If a form offers reset, it must clear stale errors too. |
| Dialog or mobile sheet · `#pattern-dialog`          | Open **Rename view**. Use [responsive dialog](../../client/src/features/core/ui/components/responsive-dialog/examples.tsx) with its header, title, optional description, panel and footer. For multi-step content see [AI setup](../../client/src/features/self-hosting/ui/ai-search-setup/dialog.tsx). | Inspect the open overlay, focus and dismissal. Check the phone sheet with touch, including its handle, backdrop and keyboard space.               |
| Notification · `#pattern-notice`                    | Use `AlertTitle`, `AlertDescription` and optional `AlertAction` for persistent information. Submit the form for a transient toast.                                                                                                                                                                      | Keep the action reachable when the message wraps. Preserve the message if action text is long.                                                    |
| List · `#pattern-list`                              | Stack item title and muted metadata, with the action after the group. For hierarchical pickers use the [tree example](../../client/src/features/core/ui/components/resource-row/examples.tsx).                                                                                                          | The next item's title is farther away than the current item's metadata. Actions wrap without squeezing the title.                                 |
| Conversation · `#pattern-chat`                      | [AgentChatView and AgentChatComposerPreview](../../client/src/features/agent-chat/ui/index.tsx) render a read-only thread and a local composer. Use the product timeline for sent messages.                                                                                                             | Check markdown, a long follow-up and the send button.                                                                                             |
| Settings · `#settings-preview`                      | [SettingsShell](../../client/src/features/settings/ui/shell.tsx) owns category navigation, search and the content column. Individual examples include `#settings-save-types`, `#settings-keyboard`, `#settings-blocklist` and `#settings-values`.                                                       | Switch categories on a phone and try a search. Gallery changes stay local.                                                                        |
| Settings tooltips · `#settings-tooltips`            | [Recent searches](../../client/src/features/settings/ui/pages/activity-recent-searches.tsx) and [BlocklistRow](../../client/src/features/settings/ui/pages/blocklist-row.tsx) use LazyTooltip for truncated content.                                                                                    | Hover the long query and check the full text.                                                                                                     |
| Activity charts · `#component-chart`                | [SpeedSection](../../client/src/features/settings/ui/pages/activity-speed.tsx) displays RangeLineChart with period controls and BarChart in the distribution accordion.                                                                                                                                 | Switch periods and open Speed distribution.                                                                                                       |
| Empty, loading and error states · `#pattern-states` | Keep the surrounding heading stable. Switch tabs to compare [MessagePanel](../../client/src/features/core/ui/registry/message-panel/message-panel.tsx) with an accessible progress message.                                                                                                             | A failure explains what happened and gives a next action. Use compact panels in narrow lists.                                                     |

## Space and type

Use the part's stock styles. For example, `CardTitle` and `DialogTitle` own
the heading font even when the generated [style guide](ui-style-guide.md)
omits the family. Render the appropriate heading level through the part.
Use each part's description for supporting text. Use semantic foreground,
muted, surface and status colours. Keep body copy readable in both themes.

Choose **compact** for scanning lists and sidebars, **regular** for forms
and overlays, or **reading** for article and chat text. On plain layout
containers start with these existing tokens. A component's internal spacing
takes precedence.

| Relationship                       | Starting gap         |
| ---------------------------------- | -------------------- |
| Title with metadata                | `gap-1` or `gap-1.5` |
| Icon and text, related buttons     | `gap-2`              |
| Options or paragraphs in one group | `gap-3`              |
| Independent fields or list entries | `gap-4`              |
| Separate groups or major regions   | `gap-6` or `gap-8`   |

A label, control and hint should read as one unit. Giving every line the same
gap makes the hint look like the next field's label. Keep one leading edge
per column. Allow lines to wrap, containers to grow and actions to move down
before shrinking type or truncating information. Check long words and narrow
sidebars. Let paragraphs breathe. Keep one clear primary action. Use spacing
or a separator before adding another surface, badge, icon or explanatory line.

For example, the [quoted post](../../client/src/features/search/ui/content-types/social.tsx)
uses a separator and aligns both rows on the same media and text columns.
Check the loading and error rows against those columns too. For action
menus, give the popup enough width for the longest label and its shortcut.
Keep the shortcut aligned to the trailing edge with the stock `MenuShortcut`.

## Design checks

[The UI lint configuration](../../scripts/checks/ui.oxlintrc.json) applies to
product TypeScript and JavaScript for the web app, extension, shared UI and
other web surfaces. Keep classes static and use recognised utilities. The
shared part owns typography, spacing, colour, shape and effects. Use its
variants and place it with layout utilities. The unstyled `Form` accepts
gaps from the spacing scale. The stock and registry sources supply the styles
and are outside this consumer check.

[Composition rules](../../scripts/checks/ui-composition.mjs) flag direct
heading and paragraph substitutes inside stock headers. Give controls
accessible names and use `LazyTooltip` for hints. Use an action-specific
icon, avoid sparkles and keep em dashes out of product copy. Keep selection
and focus outlines inside clipped surfaces. Reserve a stable scrollbar
gutter when centering content in a scrolling column. Check these visually
too, especially when text, layout or component choice depends on runtime data.

## Before handoff

The reviewer follows [ui-review](../../.agents/core/review/ui-review.md) as
written, so commit the UI change before the review. Memex does not run the
template's `ui:screens`: it drives Playwright Test against the template's
in-process test backend with fake rows seeded through that backend's API, and
Memex has neither. Memex runs its UI on `e2e:ns` namespaces with real
accounts, so the scenarios of the changed flow take the screenshots instead
([UI review evidence](../../testing/e2e/ui-evidence.md#ui-review-evidence)). The
reviewer reports the missing `ui:screens` measurements as the coverage gap the
skill describes, and uses the evidence below.

1. Mark each affected state in the scenario that reaches it (the regression
   scenario of a fix, or the existing scenario of the flow) with
   `evidence.capture('<state>', locator)`, including open and focused
   controls, hover states and, for a changed card state, the list view.
   Captures are element crops at 540p (0.75 of a 720p window) with the
   element's DOM numbers (box, padding, gap, borders, outline, colours) in
   the manifest; pass `{ scale: 1 }` only for a state whose change is a
   1-2 px line, a close colour or small text, and `{ layout: true }` only
   for page layout. Never below 0.75.
   Reproduce first: run `pnpm run ui:evidence before <scenario files>` on
   the unfixed code, where the regression scenario fails; its captures are
   the branch's before set until the PR closes. After each fix iteration run
   `pnpm run ui:evidence <scenario files>`: it captures the after at
   **390 px** and **1280 px**, each in light and dark, pairs it with the
   stored before, runs the base only for a scenario and width with no stored
   before, and writes the before/after table for the PR. A regression
   scenario that fails before the fix and passes after it is evidence of
   the fix. The command runs extension scenarios; for a web scenario run it
   by hand with `E2E_EVIDENCE` set, on the unfixed code and after the fix,
   or take the before from the running local app with
   [web routes](../../client/touchpoints/web/app-routes.tsx). A state no
   scenario reaches, and touch (the scenario's 390 px run is a narrow
   desktop browser), need screenshots by hand: before editing, then after at
   **390 px with touch** and **1280 px**, each in light and dark. Use safe
   content without private records. For a new surface record the absence of a
   baseline and use its closest sibling. Capture short video for changed
   motion or timing. Keep evidence outside Git. Include the evidence in the
   handoff and link approved uploads in a requested PR. Never publish private
   screens.
   A state that cannot exist at a width is N/A, not missing evidence, when
   the evidence states the reason: the Chrome extension's in-page sidebar
   does not open in a 390 px window, so its 390 px cells are N/A as a
   desktop-only surface: run its scenario with `--widths 1280` and state the
   390 px cells as N/A in the PR.
   If a demo cannot reach a state, mount the real component with local
   sample props and label that evidence as isolated. For backend-free phone
   checks, run Vite with `--mode benchmark` and open `/dashboard?demo=hero-preview`
   with touch emulation. Confirm that the target
   is visible in each capture. An unchanged screenshot of a closed menu
   cannot verify its open state.
2. Run `pnpm run validate:touched <files>`. Its lint step includes
   `pnpm run check:ui <files>` for changes against HEAD, including untracked
   files. The no-argument check compares with the branch base in CI and
   local PR checks. It blocks findings on changed lines. Review the rendered
   results even when lint passes.
3. For a new feature or any change to layout, hierarchy, components, themes,
   interaction or responsive behaviour, start a fresh read-only reviewer
   before calling the work ready. For isolated copy or cosmetic edits that
   affect none of those, the author performs the same visual checks. Include
   the original request, base ref, routes, states and local evidence paths.
   Omit the author's verdict. Follow the [delegation gate](../for-agents-internal/delegation/AGENTS.md).
4. The reviewer reads the diff against the supplied base. Inspect the actual screenshots, open the
   matching gallery pattern and compare a sibling in the same state. For
   gallery changes compare the underlying component examples. Inspect the
   rendered DOM for font family, size, weight, line height, colour, gaps,
   alignment, column width and overflow. Compare equivalent roles at the same
   width and theme. Explain differences through the request or the reference.
   Allow vertical growth for legibility and wrapping. Check focus, clipped
   indicators, squeezed text, dark surfaces and open overlays.
   When a shared part changes, compare its smallest and longest content,
   including wrapped touch labels. Measure the control and its containing
   box at both widths. Check each host that supplies a different surface
   colour, such as a docked sidebar and a popover.
5. Report the pattern and sibling, scope, states, measurements, evidence,
   and specific deviations or missing views. Distinguish existing issues
   from regressions. Fix confirmed findings, repeat affected captures and
   get a fresh review after fixes. A missing reviewer or missing required
   evidence is a review gap. Report it and withhold a pass. A PR description
   records the reference, review outcome and evidence for the current UI.
