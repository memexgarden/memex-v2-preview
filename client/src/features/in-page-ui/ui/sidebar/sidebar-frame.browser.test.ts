import { build } from "esbuild";
import { chromium, type Browser } from "playwright";
import { afterAll, beforeAll, expect, it, onTestFinished } from "vitest";

const BROWSER_START_TIMEOUT_MS = 120_000;
const ORIGIN = "https://sidebar.test";

let browser: Browser;
let script: string;

// The real frame of the sidebar between two buttons of a page.
const PAGE = `
  import { createElement as h } from "react";
  import { createRoot } from "react-dom/client";
  import { createAppRuntimeConfig } from "@/features/core/live/create-app-runtime-config";
  import { createPublicFrontendApp } from "@/features/core/live/create-public-frontend-app";
  import { ConsoleLoggerService } from "@app/common/features/core/services/console-logger-service";
  import { ExtUIContext } from "@/features/core/live/ui/context-provider";
  import { FrontendAppProvider } from "@/features/core/ui/frontend-app-context";
  import { SidebarFrame } from "./sidebar-frame";

  const { app } = createPublicFrontendApp({
    runtimeConfig: createAppRuntimeConfig(),
    logger: new ConsoleLoggerService({ minLevel: "error" }),
  });
  const uiCapabilities = { selfHosting: { ServerUpdateNotice: () => null } };
  const root = createRoot(document.querySelector("#root"));
  globalThis.showSidebar = (props) => root.render(
    h(FrontendAppProvider, { app },
      h(ExtUIContext.Provider, { value: { uiCapabilities } },
        h("button", null, "Before"),
        h(SidebarFrame, { width: 410, minWidth: 410, ...props },
          h("button", null, "Show notes")),
        h("button", null, "After"))));
`;

const PHONE = {
  useMobileActionBarLayout: true,
  useMobileOverlaySidebarLayout: true,
};

beforeAll(async () => {
  const bundle = await build({
    stdin: { resolveDir: import.meta.dirname, contents: PAGE },
    tsconfig: new URL("../../../../../tsconfig.json", import.meta.url).pathname,
    define: {
      "import.meta.env": JSON.stringify({
        VITE_MEMEX_PUBLIC_ORIGIN: ORIGIN,
        VITE_MEMEX_PUBLISHABLE_KEY: "offline",
      }),
      "process.env.NODE_ENV": '"production"',
      "process.env": "{}",
    },
    loader: { ".css": "empty", ".svg": "text", ".png": "empty" },
    jsx: "automatic",
    bundle: true,
    minify: true,
    write: false,
    logLevel: "error",
  });
  script = bundle.outputFiles[0].text;
  browser = await chromium.launch({
    channel: process.env.GITHUB_ACTIONS === "true" ? "chrome" : undefined,
  });
}, BROWSER_START_TIMEOUT_MS);
afterAll(() => browser?.close());

it.each([
  { sidebar: "closed phone", props: PHONE, stops: [] },
  {
    sidebar: "open phone",
    props: { ...PHONE, isSidebarOpen: true },
    stops: ["Show notes"],
  },
  {
    sidebar: "phone rail beside the page",
    props: { ...PHONE, shouldShowMobileActionBarRail: true },
    stops: ["Show notes"],
  },
  { sidebar: "closed docked", props: {}, stops: [] },
])("Tab reaches $stops in the $sidebar sidebar", async ({ props, stops }) => {
  const page = await browser.newPage();
  onTestFinished(() => page.close());
  await page.route("**/*", (route) =>
    route.fulfill({ contentType: "text/html", body: '<div id="root"></div>' }),
  );
  await page.goto(ORIGIN);
  await page.addScriptTag({ content: script });
  await page.evaluate(
    (frame) => Reflect.get(globalThis, "showSidebar")(frame),
    props,
  );
  await page.getByText("Before", { exact: true }).focus();
  const reached: string[] = [];
  while (reached.at(-1) !== "After" && reached.length < 5) {
    await page.keyboard.press("Tab");
    reached.push(await page.locator(":focus").innerText());
  }
  expect(reached).toEqual([...stops, "After"]);
});
