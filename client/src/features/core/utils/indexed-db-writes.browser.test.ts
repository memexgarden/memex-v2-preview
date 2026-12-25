import { build } from "esbuild";
import { chromium, type Browser } from "playwright";
import { afterAll, beforeAll, expect, test } from "vitest";

type Write = { name: string; start: (signal: AbortSignal) => Promise<unknown> };

declare const writes: Write[];
declare const reports: string[];

let browser: Browser;
let script: string;
beforeAll(async () => {
  const bundle = await build({
    stdin: {
      resolveDir: `${import.meta.dirname}/../..`,
      contents: `
        import { Effect } from "effect";
        import { ContentViewerFilesStorage } from "./content-viewer/storage/content-viewer-files-storage";
        import { ImageSupportStorage } from "./images/storage/image-support-storage";
        import { KindleClippingsToolStorage } from "./kindle-clippings/storage/kindle-clippings-tool-storage";
        import { PromptTemplatesIndexedDbStorage } from "./prompt-templates/storage/prompt-templates-indexed-db-storage";
        const reports = [];
        console.error = (message) => reports.push(message);
        const deps = {
          logger: { error: (message) => reports.push(message) },
          getIndexedDBFactory: () => indexedDB,
          getIndexedDB: () => indexedDB,
        };
        const files = new ContentViewerFilesStorage(deps);
        const images = new ImageSupportStorage(deps);
        const clippings = new KindleClippingsToolStorage(deps);
        const templates = new PromptTemplatesIndexedDbStorage(deps);
        const row = {
          id: "1", user_id: "1", data: {}, created_at: 1, updated_at: 1, deleted_at: null,
        };
        const writes = Object.entries({
          saveFile: () => files.saveFile({ cacheKey: "1", bytes: new Uint8Array([1]), lastAccessed: 1 }),
          cacheImage: () => images.cacheImage({ url: "1", lastAccessed: 1 }),
          deleteImage: () => images.deleteImage("1"),
          saveLastImportState: () => clippings.saveLastImportState({ savedAt: 1 }),
          deleteLastImportState: () => clippings.deleteLastImportState(),
          saveLastManualImportStartedAt: () => clippings.saveLastManualImportStartedAt({ userId: "a", startedAt: 1 }),
          putRows: () => templates.putRows([row]),
          setMetadata: () => templates.setMetadata("key", 1),
        }).map(([name, write]) => ({
          name,
          start: (signal) => Effect.runPromiseExit(write(), { signal }),
        }));
        Object.assign(globalThis, { writes, reports });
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
}, 30_000);
afterAll(() => browser?.close());

/** Runs each write of the four storages, and its caller leaves at once. */
async function runWrites({ refuse }: { refuse: boolean }) {
  const page = await browser.newPage();
  try {
    await page.route("**/*", (route) =>
      route.fulfill({ body: "<html></html>", contentType: "text/html" }),
    );
    await page.goto("https://localhost/");
    await page.addScriptTag({ content: script });
    return await page.evaluate(async (isRefused) => {
      const committed: string[] = [];
      let current = "";
      const { transaction } = IDBDatabase.prototype;
      IDBDatabase.prototype.transaction = function (...args) {
        const started = transaction.apply(this, args);
        const name = current;
        started.addEventListener("complete", () => committed.push(name));
        if (isRefused) queueMicrotask(() => started.abort());
        return started;
      };
      const reported: Record<string, number> = {};
      for (const write of writes) {
        current = write.name;
        reports.length = 0;
        const caller = new AbortController();
        const done = write.start(caller.signal);
        caller.abort();
        await done;
        reported[write.name] = reports.length;
      }
      return { committed, reported };
    }, refuse);
  } finally {
    await page.close();
  }
}

const WRITES = [
  "saveFile",
  "cacheImage",
  "deleteImage",
  "saveLastImportState",
  "deleteLastImportState",
  "saveLastManualImportStartedAt",
  "putRows",
  "setMetadata",
];

test("each write finishes after its caller leaves", async () => {
  expect(await runWrites({ refuse: false })).toEqual({
    committed: WRITES,
    reported: Object.fromEntries(WRITES.map((name) => [name, 0])),
  });
});

test("each write that the browser refuses is reported once, also after its caller leaves", async () => {
  expect(await runWrites({ refuse: true })).toEqual({
    committed: [],
    reported: Object.fromEntries(WRITES.map((name) => [name, 1])),
  });
});
