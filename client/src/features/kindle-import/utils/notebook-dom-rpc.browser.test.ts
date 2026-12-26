import { afterAll, beforeAll, expect, onTestFinished, test } from "vitest";
import { build } from "esbuild";
import { chromium, type Browser } from "playwright";
import type { KindleImportNotebookDomResponse } from "./messages";

declare const clicks: string[];
declare const responses: KindleImportNotebookDomResponse[];
declare const requestNotebook: () => void;
declare const unload: () => void;

let browser: Browser;
let script: string;
beforeAll(async () => {
  const bundle = await build({
    stdin: {
      resolveDir: import.meta.dirname,
      contents: `
        import { WebExtensionService } from "@/features/web-extension-api/services/web-extension-service";
        import { KINDLE_IMPORT_NOTEBOOK_DOM_REQUEST_MESSAGE_TYPE } from "./messages";
        import { setupKindleImportNotebookDomRpc } from "./notebook-dom-rpc";
        const listeners = new Set();
        const onMessage = {
          addListener: (listener) => listeners.add(listener),
          removeListener: (listener) => listeners.delete(listener),
        };
        const clicks = [];
        const responses = [];
        document.addEventListener("click", ({ target }) => clicks.push(target.id));
        const unload = setupKindleImportNotebookDomRpc(
          new WebExtensionService({ runtime: { onMessage } }),
        );
        const requestNotebook = () => {
          for (const listener of listeners)
            listener(
              { type: KINDLE_IMPORT_NOTEBOOK_DOM_REQUEST_MESSAGE_TYPE },
              {},
              (response) => responses.push(response),
            );
        };
        Object.assign(globalThis, { clicks, responses, requestNotebook, unload });
      `,
    },
    tsconfig: new URL("../../../../tsconfig.json", import.meta.url).pathname,
    define: { "import.meta.env": "{}" },
    bundle: true,
    write: false,
  });
  script = bundle.outputFiles[0].text;
  browser = await chromium.launch({
    channel: process.env.GITHUB_ACTIONS === "true" ? "chrome" : undefined,
  });
});
afterAll(() => browser?.close());

/** A page with the two book rows that the clicks go to, and a clock that the test moves. */
async function openNotebook() {
  const page = await browser.newPage();
  onTestFinished(() => page.close());
  await page.clock.install();
  await page.setContent(`
    <div id="B00555X8OA" class="kp-notebook-library-each-book">Thinking, Fast and Slow</div>
    <div id="B08G9PRS1K" class="kp-notebook-library-each-book">Project Hail Mary</div>
  `);
  await page.addScriptTag({ content: script });
  await page.evaluate(() => requestNotebook());
  return page;
}

test("opens each book once and then answers", async () => {
  const page = await openNotebook();
  await page.clock.runFor(30_000);
  expect(await page.evaluate(() => clicks)).toEqual([
    "B00555X8OA",
    "B08G9PRS1K",
  ]);
  expect(
    await page.evaluate(() => responses.map(({ status }) => status)),
  ).toEqual(["success"]);
});

test("stops the clicks when the content script unloads", async () => {
  const page = await openNotebook();
  await page.clock.runFor(100);
  expect(await page.evaluate(() => clicks)).toEqual(["B00555X8OA"]);

  await page.evaluate(() => unload());
  await page.clock.runFor(30_000);

  expect(await page.evaluate(() => clicks)).toEqual(["B00555X8OA"]);
  expect(
    await page.evaluate(() => responses.map(({ status }) => status)),
  ).toEqual(["error"]);
});
