# UI design

Read `docs/agents/ui-components.md` and, for custom markup,
`docs/agents/ui-style-guide.md`. Follow `optimistic-ui.md` for data changes.
Update state first, run work asynchronously, correct failures and show
errors in place. This is a pattern, not a required helper.

## Before you write markup

Check props and variants at each layer in order. New pages use fitting coss
parts, not handmade controls. Try coss parts, particles,
Base UI shadcn components, blocks and charts, template core, project parts,
then local parts. Read registry JSON and package requirements before installing.
Build on Base UI only. Establish existing controls' open and focused states
on the review base before replacement. Report missing pairs as coverage
findings. Never rewrite the base.

## While you style

Prefer shared props, then direct coss composition, then approved registry
forks. Avoid pass-through wrappers. Never edit CLI output or copy size
classes. Use role tokens and Tailwind classes from the guide. For missing
roles define template or project tokens in both themes outside CLI variables.
Add no new color, size, radius, shadow or spacing values. Avoid new CSS,
modules, CSS-in-JS, arbitrary values and nested cards.
Separate sections with space, headings or lines.

## Before you say that the work is done

Check the diff and all affected states.

- Use responsive dialogs, standard form, row, loading and focus patterns,
  configured icons and small-scale or named spacing. Avoid bracket values. No Base UI imports
  on product pages. Verify keyboard use, visible focus and accessible names.
- Inspect token consumers, aliases, mappings and states before changing
  shared tokens. Preserve unrelated appearance. Inspect changed surfaces,
  borders and fills in both themes.
- Preserve router matching for child paths, similar prefixes and case.
  Keep link destination, target, rel, downloads and explanatory icons.
  Compare each Button variant as anchor and button. Remove conflicting styles.
- Remove obsolete props, wrappers and classes. Search all stylesheets for
  stale selectors including groups and media queries. Avoid duplicate
  page containers or replacement headings.
- Show new parts and variants on `/components` and document them in the same
  change. Remove or rename gallery examples of removed variants, so labels
  match what remains. Register new controls in `registry.json` or
  `registry.project.json`. Correct document facts the change made wrong.
- Fix every `horizontalOverflow` in affected 390 px JSON. Compare mobile
  overlays with existing equivalents for corners, handles, close and spacing.

Run `AGENTS.md` checks including typecheck. Shared-component changes also
run `pnpm run test:browser --forbid-only` in local PR checks and CI.

## Last step: independent UI review

[Fast mode](fast-mode.md) postpones this step until hardening.

For a fix, run `pnpm run ui:screens --before --route <pattern>` when the
problem shows, before the code change. The reviewer's base then comes from
that store; see "Before and after a fix" in `docs/agents/ui-screens.md`.
Commit first. Start a fresh `ui-review` subagent with only the verbatim
request, base ref for `git diff <base>...HEAD` and captures, and changed
route patterns from `client/src/features/core/ui/routes.tsx`.
The reviewer captures base and current routes and siblings with
`pnpm run ui:screens` and reports findings without code changes. Give no
author summary or reasons.
Fix each finding or explain why it remains. Get consent for proposed
document or skill changes. Commit UI fixes and repeat with a fresh reviewer
and identical inputs. Report unavailable reviewers. Never certify your own UI.
