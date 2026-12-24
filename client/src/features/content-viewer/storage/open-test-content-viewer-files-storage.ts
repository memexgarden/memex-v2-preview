import { Effect } from "effect";
import { build } from "esbuild";
import { chromium, type Browser } from "playwright";
import { afterAll, beforeAll, onTestFinished } from "vitest";
import type {
  CachedContentViewerFile,
  ContentViewerFilesStorageInterface,
} from "./types";

const BROWSER_HOOK_TIMEOUT_MS = 30_000;
let browser: Browser;
let script: string;

beforeAll(async () => {
  const bundle = await build({
    stdin: {
      contents: `
        import { Effect } from "effect";
        import { ContentViewerFilesStorage } from "./content-viewer-files-storage";
        const storage = new ContentViewerFilesStorage({ logger: console });
        export const getFile = (keys) => Effect.runPromise(storage.getFile(keys));
        export const saveFile = (file) => Effect.runPromise(storage.saveFile(file));
      `,
      resolveDir: import.meta.dirname,
    },
    bundle: true,
    write: false,
    globalName: "viewerFiles",
  });
  script = bundle.outputFiles[0].text;
  // The app tests run in a separate CI job from the Playwright browser install.
  browser = await chromium.launch({
    headless: true,
    channel: process.env.GITHUB_ACTIONS === "true" ? "chrome" : undefined,
  });
}, BROWSER_HOOK_TIMEOUT_MS);
afterAll(async () => browser?.close(), BROWSER_HOOK_TIMEOUT_MS);

// A separate connection reads the committed files without the Storage.
function readRows(): Promise<CachedContentViewerFile[]> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open("content-viewer-file-cache");
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const transaction = db.transaction("files", "readonly");
      const request = transaction.objectStore("files").getAll();
      transaction.oncomplete = () => resolve(request.result);
      transaction.onabort = () => reject(transaction.error);
      db.close();
    };
  });
}

/** The real file Storage on the IndexedDB of a new browser context. */
export async function openTestContentViewerFilesStorage() {
  const page = await browser.newPage();
  onTestFinished(() => page.close());
  await page.route("**/*", (route) =>
    route.fulfill({ contentType: "text/html", body: "<!doctype html>" }),
  );
  await page.goto("https://viewer.test/");
  await page.addScriptTag({ content: script });
  const store = await page.evaluateHandle<{
    getFile(keys: string[]): Promise<CachedContentViewerFile | null>;
    saveFile(file: CachedContentViewerFile): Promise<void>;
  }>("viewerFiles");
  let reads = 0;
  const storage: ContentViewerFilesStorageInterface = {
    getFile: (cacheKeys) =>
      Effect.promise(() => {
        reads += 1;
        return store.evaluate((db, keys) => db.getFile(keys), cacheKeys);
      }),
    saveFile: (file) =>
      Effect.promise(() =>
        store.evaluate((db, input) => db.saveFile(input), file),
      ),
  };
  // The first read makes the database, so that the rows can be read.
  await store.evaluate((db) => db.getFile(["none"]));
  return {
    storage,
    rows: () => page.evaluate(readRows),
    reads: () => reads,
    /** The browser takes each file but does not store it, as with a full disk. */
    refuseWrites: () =>
      page.evaluate(() => {
        const { put } = IDBObjectStore.prototype;
        IDBObjectStore.prototype.put = function (...args) {
          const request = put.apply(this, args);
          request.addEventListener("success", () => this.transaction.abort());
          return request;
        };
      }),
  };
}
