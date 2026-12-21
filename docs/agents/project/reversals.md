# Reversals

Decisions of the template that Memex reverses everywhere. The codes stay the
same as in the earlier list of review exceptions, which held them as rows with
"Everywhere" in Where.

- RX-01: `docs/agents/ui-components.md`, "Foundation". Icon and image sizes in
  pixels, such as `size="16px"`, and the size presets of `SvgRenderer`, are
  allowed. Reason: `size` is the API of the icon components. Each value is a
  step of the Tailwind scale (a multiple of 2 px, so 16 px is `size-4` and
  18 px is `size-4.5`). A value between the steps, such as 13 px or 17.6 px, is
  not covered. Approved by Oliver Sauter.
- RX-02: `docs/agents/ui-components.md`, "Foundation". Numeric layers are
  allowed: `zIndex` of `useOverlay`, and classes such as `z-1001` or
  `z-2147483646`. Reason: the layers must be in order across surfaces that do
  not share a stacking context: the dashboard, the overlays above it, and the
  parts that sit on top of other websites. Stock `z-50` puts them in the wrong
  order. One shared list of layers would replace this, and is a larger change.
  Approved by Oliver Sauter.
- RX-03: `docs/agents/ui-components.md`, "Foundation". Inline values that the
  code calculates, reads from the browser, or passes to a library are allowed.
  Reason: a class cannot hold them: measured positions, the size of the
  keyboard, `env(safe-area-inset-*)`, limits from the viewport, font
  descriptors, chart margins, and the styles that list, PDF and drag libraries
  take as options. Approved by Oliver Sauter.
