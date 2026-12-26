import type { Plugin } from "vite";
import { toShadowRootStyles } from "./shadow-root-styles";

// Asks for a few theme tokens without the rest of the stylesheet:
// `theme.css?inline&memex-theme-tokens`.
const TOKENS_QUERY = /[?&]memex-theme-tokens\b/;
const INLINE_CSS_MODULE = /^export default ("(?:[^"\\]|\\.)*");?$/;

/** The tokens of `in-page-ui/ui/standby/standby.css`. */
const TOKENS = [
  "accent",
  "background",
  "border",
  "foreground",
  "input",
  "popover",
  "ring",
];

const RULE = /([^{}]*)\{([^{}]*)\}/g;
const DECLARATION = /(--[\w-]+)\s*:\s*([^;]+)/g;
const USED_TOKEN = /var\(\s*(--[\w-]+)/g;

/**
 * The values that an injected UI with the whole theme gives these tokens on
 * its shadow host, with the tokens that they use.
 */
export function pickThemeTokens(css: string, names = TOKENS): string {
  const themes = [":host", ":host(.dark)"].map((selector) => ({
    selector,
    values: new Map<string, string>(),
  }));
  const { shadowRootCss } = toShadowRootStyles(css);
  for (const [, selectors, body] of shadowRootCss.matchAll(RULE)) {
    const theme = themes.find(({ selector }) =>
      selectors.split(",").some((part) => part.trim() === selector),
    );
    if (!theme) continue;
    for (const [, name, value] of body.matchAll(DECLARATION)) {
      theme.values.set(name, value.trim());
    }
  }

  const picked = new Set<string>();
  const pick = (name: string) => {
    if (picked.has(name)) return;
    const values = themes.flatMap((theme) => theme.values.get(name) ?? []);
    if (values.length === 0) throw new Error(`The theme has no ${name}`);
    picked.add(name);
    for (const value of values) {
      for (const [, used] of value.matchAll(USED_TOKEN)) pick(used);
    }
  };
  for (const name of names) pick(`--${name}`);

  return themes
    .map(({ selector, values }) => {
      const body = [...values]
        .filter(([name]) => picked.has(name))
        .map(([name, value]) => `${name}:${value}`);
      return `${selector}{${body.join(";")}}`;
    })
    .join("");
}

export function createThemeTokensPlugin(): Plugin {
  return {
    name: "memex-theme-tokens",
    enforce: "post",
    transform(code, id) {
      if (!TOKENS_QUERY.test(id)) return null;
      const match = INLINE_CSS_MODULE.exec(code.trim());
      if (!match) {
        this.error(
          `${id} is not an inlined stylesheet module; import it with \`?inline&memex-theme-tokens\`.`,
        );
      }
      return {
        code: `export default ${JSON.stringify(pickThemeTokens(JSON.parse(match[1])))}`,
        map: { mappings: "" },
      };
    },
  };
}
