import { build } from "esbuild";
import { Effect } from "effect";
import { chromium, type Browser } from "playwright";
import { afterAll, beforeAll, expect, onTestFinished, test } from "vitest";
import type { IndexedDbAdapter } from "./indexed-db-adapter";

declare const database: { adapter: IndexedDbAdapter; Effect: typeof Effect };

const ORIGIN = "https://database.test";

let browser: Browser;
let script: string;
beforeAll(async () => {
  const bundle = await build({
    stdin: {
      resolveDir: import.meta.dirname,
      contents: `
        import { IndexedDbAdapter } from "./indexed-db-adapter";
        export { Effect } from "effect";
        export const adapter = new IndexedDbAdapter({
          dbName: "notes",
          version: 1,
          stores: [{ name: "notes", keyPath: "id" }],
          getIndexedDBFactory: () => indexedDB,
        });
      `,
    },
    tsconfig: new URL("../../../../tsconfig.json", import.meta.url).pathname,
    bundle: true,
    write: false,
    globalName: "database",
  });
  script = bundle.outputFiles[0].text;
  browser = await chromium.launch({
    channel: process.env.GITHUB_ACTIONS === "true" ? "chrome" : undefined,
  });
}, 120_000);
afterAll(() => browser?.close());

test("reads and writes again after the browser closed the connection", async () => {
  const page = await browser.newPage();
  onTestFinished(() => page.close());
  await page.route("**/*", (route) =>
    route.fulfill({ body: "<html></html>", contentType: "text/html" }),
  );
  await page.goto(ORIGIN);
  await page.addScriptTag({ content: script });
  const closed = await page.evaluateHandle(async () => {
    const { adapter, Effect: effect } = database;
    await effect.runPromise(adapter.put("notes", { id: "old" }));
    const connection = await adapter.open();
    return {
      event: new Promise<void>((resolve) => {
        connection.addEventListener("close", () => resolve());
      }),
    };
  });

  const devtools = await page.context().newCDPSession(page);
  await devtools.send("Storage.clearDataForOrigin", {
    origin: ORIGIN,
    storageTypes: "indexeddb",
  });
  await closed.evaluate(({ event }) => event);

  const notes = await page.evaluate(async () => {
    const { adapter, Effect: effect } = database;
    await effect.runPromise(adapter.put("notes", { id: "new" }));
    return effect.runPromise(adapter.getAll("notes"));
  });
  expect(notes).toEqual([{ id: "new" }]);
});
