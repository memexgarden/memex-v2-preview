import { compile } from "@tailwindcss/node";
import { Scanner } from "@tailwindcss/oxide";
import { build } from "esbuild";
import { chromium, type Browser } from "playwright";
import { afterAll, beforeAll, onTestFinished } from "vitest";
import { toShadowRootStyles } from "../../../../../build-config/plugins/shadow-root-styles";

const BROWSER_START_TIMEOUT_MS = 120_000;
const ORIGIN = "https://messages.test";

interface Device {
  width: number;
  height: number;
  isPhone: boolean;
  /** The size that the website sets on its root element. */
  rootFontSize?: string;
  /** The website. Its content policy also applies to the page tools. */
  url?: string;
  contentSecurityPolicy?: string;
}

/** Bundles `contents` into a page of a real browser. It has no network. */
export function setupBrowserPage({
  contents,
  resolveDir,
}: {
  contents: string;
  resolveDir: string;
}) {
  let browser: Browser;
  let html: string;

  beforeAll(async () => {
    const src = new URL("../../../../", import.meta.url).pathname;
    const ui = `${src}features/core/ui/`;
    const styles = await compile(`@import "./theme.css";`, {
      base: ui,
      onDependency: () => {},
    });
    const classNames = new Scanner({
      sources: [
        "core/ui/coss/**/*",
        "core/ui/registry/toast/**/*",
        "core/ui/components/**/*",
        "core/ui/project-registry/**/*",
        "core/ui/mobile-glass.ts",
        "in-page-ui/ui/**/*",
      ].map((pattern) => ({
        base: `${src}features`,
        pattern,
        negated: false,
      })),
    }).scan();
    const documentCss = styles.build(classNames);
    const { shadowRootCss, propertyDeclarations } =
      toShadowRootStyles(documentCss);
    const injectedStyles = Object.entries({
      shadowRootCss,
      propertyDeclarations,
      fontFaceRules: [],
      documentCssEdits: [],
    }).map(
      ([name, value]) => `export const ${name} = ${JSON.stringify(value)}`,
    );
    const bundle = await build({
      stdin: { resolveDir, contents },
      tsconfig: `${src}../tsconfig.json`,
      define: {
        "import.meta.env": JSON.stringify({
          VITE_MEMEX_PUBLIC_ORIGIN: ORIGIN,
          VITE_MEMEX_PUBLISHABLE_KEY: "offline",
        }),
        "process.env.NODE_ENV": '"production"',
        "process.env": "{}",
      },
      plugins: [
        {
          // The Vite plugin that gives injected UI its styles in the app.
          name: "shadow-root-styles",
          setup: ({ onLoad }) =>
            onLoad({ filter: /\.css$/ }, ({ suffix }) =>
              suffix.includes("memex-shadow-root")
                ? { contents: injectedStyles.join("\n"), loader: "js" }
                : { contents: "", loader: "empty" },
            ),
        },
      ],
      loader: { ".svg": "text", ".png": "empty" },
      jsx: "automatic",
      bundle: true,
      minify: true,
      write: false,
      logLevel: "error",
    });
    const script = bundle.outputFiles[0].text.replaceAll(
      "</script",
      "<\\/script",
    );
    html = `<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><style>${documentCss}</style><div id="root"></div><script>${script}</script>`;
    browser = await chromium.launch({
      channel: process.env.GITHUB_ACTIONS === "true" ? "chrome" : undefined,
    });
  }, BROWSER_START_TIMEOUT_MS);
  afterAll(() => browser?.close());

  return async function openPage({
    width,
    height,
    isPhone,
    rootFontSize,
    url = ORIGIN,
    contentSecurityPolicy,
  }: Device) {
    const context = await browser.newContext({
      viewport: { width, height },
      isMobile: isPhone,
      hasTouch: isPhone,
    });
    onTestFinished(() => context.close());
    context.setDefaultTimeout(5_000);
    await context.route("**/*", (route) =>
      route.request().isNavigationRequest()
        ? route.fulfill({
            contentType: "text/html",
            body: html,
            headers: contentSecurityPolicy
              ? { "content-security-policy": contentSecurityPolicy }
              : {},
          })
        : route.abort(),
    );
    const page = await context.newPage();
    await page.goto(url);
    if (rootFontSize)
      await page.addStyleTag({
        content: `html { font-size: ${rootFontSize} }`,
      });
    return page;
  };
}
