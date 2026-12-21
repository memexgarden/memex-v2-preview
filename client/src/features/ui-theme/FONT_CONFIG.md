# Font Configuration

The app uses Inter Variable for the default text and headings and Geist Mono Variable for monospace text. Both come from [Fontsource](https://fontsource.org/).

## Change the fonts

To change an app default, update the Fontsource imports and the applicable `--font-sans`, `--font-heading` or `--font-mono` token in [template.css](../core/ui/template.css).

For a local font file, update the source and font-family definitions in both places that load fonts.

- Web entry points import [fonts.css](fonts.css), which defines `@font-face` rules.
- The extension font loader generates `@font-face` rules from `LOCAL_FONT_FACES` in [ui/font-loader.tsx](ui/font-loader.tsx).

## Available Fonts

Browse available fonts at [fontsource.org](https://fontsource.org/fonts) or [GitHub](https://github.com/fontsource/font-files).

## Font configuration API

In [font-config.ts](font-config.ts), `setFont()` changes the in-memory value that `getFont()` returns. The stylesheet and font loader determine which fonts the app renders.
