---
paths:
  - "client/src/**/*.tsx"
  - "client/src/**/*.css"
  - "common/src/**/*.tsx"
---

# UI work: gate

Before any UI edit, open `docs/for-agents-internal/ui-components/AGENTS.md`
and obey its gate:

1. Find the part for your need in its "Find the part" table, and copy the
   wiring of the in-repo usage it names.
2. Use the real component with its stock props, variants and sub-parts inside
   its own root. Never copy its class strings onto plain elements, and never
   hand-build a control that a part supplies.
3. Use layout classes only. Follow the core approval policy for project-owned extensions.
4. Stock tokens only: no new colour, size, radius, shadow, spacing or bracket
   value.
5. When no part fits, follow `.agents/memex/development/AGENTS.md` and the active project rules.
6. State and handlers go in UI Logic (`docs/for-agents-internal/frontend-logic/AGENTS.md`).
7. Update optimistically wherever possible. Every async operation reports its
   failure to the error system and shows it to the user at the place of the
   change.
8. Confirm each change visually in the running app (390 px and desktop, light
   and dark). A functional UI change also gets the tests that its risk calls
   for.

Theme files, component layers and style rules: the "Theme, components and
styles" section of that leaf, which follows the boilerplate's
`docs/agents/ui-components.md`. Use the [`ui-design` guide](../../.agents/core/development/ui-design.md) for the final
checks, with the Memex differences that the leaf lists. The `/components`
route shows every part.
