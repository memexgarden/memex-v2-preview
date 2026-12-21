# UI review

## Inputs

Accept only the verbatim request, Git base ref and changed route patterns
from `client/src/features/core/ui/routes.tsx`. Exclude seeded addresses and
author commentary. Read repository rules, `unslop`, `docs/agents/ui-components.md`
and `docs/agents/ui-screens.md`. Keep the review read-only.

## Take the screens

1. Check `git status --short`. Report uncommitted UI as missing evidence.
   Run `git rev-parse <base>` and `git diff <base>...HEAD`. Inspect both
   route tables. List siblings sharing navigation level and layout. URL
   prefixes alone do not qualify. A detail page is not a sibling of its list
   page. If no sibling exists, say so. Do not invent one.
2. Use only the fixture command with fake services and rows. Never access
   live applications or real data. Repeat `--route` for all changed patterns
   and siblings in each run. Supply the resolved base commit.

```sh
pnpm run ui:screens --name current --route /notes
pnpm run ui:screens --ref <base> --name base --route /notes
```

3. Open PNGs with an image tool and read matching JSON under
   `client/.browser-test/screens/{current,base}/`. Match every route and
   state at 1280 and 390 px in both themes. A state with `desktopOnly` has no
   390 px pictures: accept its reason as the N/A, or report it when the phone
   layout does show the surface. A base JSON with `before.origin: "stored"`
   comes from the branch's store. With `before.kind: "before"` it is the
   before that the author took when the problem showed; with `"base"` an
   earlier run took it at the base commit. Accept both as the base. Report `olderBase: true` as a limit, not a fault. Pictures are
   at 0.75 (`scale` in the JSON); `element` crops one part. Take sizes,
   spacing and colours from the JSON numbers, not from the pixels. For new
   routes explain the absent base and compare siblings. Without siblings state limits and use the
   shared pattern. Report unavailable commands, failed captures and missing
   states as findings. Never pass incomplete evidence.

## Run four checks

1. Compare the complete diff, PNGs and measurements against the request.
   Verify behavior in code. Flag missing or extra UI, text, behavior and
   unintended sibling changes. Report base defects as such, not as
   regressions, and never as a reason for unrelated code changes.
   Allow intended text changes and necessary height.
2. Check coss parts, particles, Base UI shadcn components, blocks and charts,
   template core, project and local parts in order. Inspect
   `https://coss.com/ui/r/<name>.json` and `https://coss.com/ui/r/p-<part>-<n>.json`.
   Require Base UI foundations, direct stock imports, matching guide tokens,
   standard forms, rows, loading and focus. Reject custom CSS, modules,
   CSS-in-JS, bracket values, direct page Base UI imports, pass-through wrappers
   and unnecessary handmade controls. Check `iconLibrary` in `components.json`.
   Brand logos allow `simple-icons`.
3. Require one `h1` matching sibling `fontSize` and `fontWeight` and matching
   equivalent heading sizes. Confirm the content column visually. Compare
   `column.width`, `column.x` and `gaps`. Allow 1 px rounding for positions
   and gaps. Require documented or requested reasons for differences.
   Compare equivalent phone overlays.
4. List distinct `gaps` and flag unexplained spacing. Check `headings` in
   visual order for skipped levels. Confirm one main alignment in PNGs and
   `leftEdges`. Flag unrequested new edges even with named insets and
   unexplained height growth over 10% for unchanged content. Require visible
   empty states. At 390 px require false `horizontalOverflow` and
   `document.width` within `viewport.width`. Inspect text, controls, borders
   and focus in both themes for readability. JSON does not measure contrast.
   Never claim a contrast ratio from a picture.

## Report

Give the resolved base, routes, siblings, states, widths, themes, evidence
paths and limits. List each fault separately.

```text
### 1. <short name>
- Check: scope | components | sibling pages | visual craft
- Where: <route, state, width, theme, changed file:line>
- Evidence: <JSON values, PNG details, failed command or missing screen, new or in base>
- Cause: <missing component | document gap | skill gap>
- Fix: <new part and layer or exact document/skill edit and path>
```

Choose one cause. Use missing component when no part fits, document gap for
missing, wrong or unclear rules and skill gap for missed steps despite clear
rules. For a gap, quote the exact text to add or replace. A code fix alone
does not satisfy the field.
Include preventive instructions for coverage gaps. End with `Verdict: pass`
or `Verdict: N findings`.
