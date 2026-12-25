import { Effect } from "effect";
import { build } from "esbuild";
import { chromium, type Browser } from "playwright";
import { afterAll, beforeAll } from "vitest";
import type {
  KindleClippingsToolStorage,
  KindleClippingsToolStorageInterface,
} from "./kindle-clippings-tool-storage";
import type { StoredKindleClippingsImportState } from "./types";

const BROWSER_HOOK_TIMEOUT_MS = 30_000;
// The page script exports the storage and the Effect that runs its methods.
declare const clippings: { Effect: typeof Effect };
let browser: Browser;
let script: string;

beforeAll(async () => {
  const bundle = await build({
    stdin: {
      contents: `export * from "./kindle-clippings-tool-storage";
        export { WebChromeLocalStorage } from "@/features/local-storage/storage/web-chrome-local-storage";
        export { Effect } from "effect";`,
      resolveDir: import.meta.dirname,
    },
    tsconfig: new URL("../../../../tsconfig.json", import.meta.url).pathname,
    define: { "import.meta.env": "{}" },
    bundle: true,
    write: false,
    globalName: "clippings",
  });
  script = bundle.outputFiles[0].text;
  browser = await chromium.launch({
    headless: true,
    channel: process.env.GITHUB_ACTIONS === "true" ? "chrome" : undefined,
  });
}, BROWSER_HOOK_TIMEOUT_MS);
afterAll(async () => browser?.close(), BROWSER_HOOK_TIMEOUT_MS);

type StoredImportRow = Partial<Omit<StoredKindleClippingsImportState, "id">> & {
  id: string;
  startedAt?: number;
};

// A separate connection reads the rows without the Storage.
function readRows(): Promise<StoredImportRow[]> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open("kindle-clippings-tool-import-state");
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const transaction = db.transaction("imports", "readonly");
      const request = transaction.objectStore("imports").getAll();
      transaction.oncomplete = () => resolve(request.result);
      transaction.onabort = () => reject(transaction.error);
      db.close();
    };
  });
}

function upgradeDatabase(): Promise<void> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open("kindle-clippings-tool-import-state", 2);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      open.result.close();
      resolve();
    };
  });
}

function fillLocalStorage(): void {
  for (let size = 1024 * 1024; size >= 1; size = Math.floor(size / 2)) {
    try {
      for (let index = 0; ; index += 1) {
        localStorage.setItem(`${size}-${index}`, "x".repeat(size));
      }
    } catch {
      // The storage has no room for this size.
    }
  }
}

/** The real clippings Storage on the IndexedDB of a new browser context. */
export async function openKindleClippingsStorage() {
  const page = await browser.newPage();
  await page.route("**/*", (route) =>
    route.fulfill({ contentType: "text/html", body: "<!doctype html>" }),
  );
  await page.goto("https://clippings.test/");
  await page.addScriptTag({ content: script });
  const store = await page.evaluateHandle<KindleClippingsToolStorage>(
    `new clippings.KindleClippingsToolStorage({
      storage: new clippings.WebChromeLocalStorage({ storage: localStorage }),
      getIndexedDB: () => indexedDB,
      logger: console,
    })`,
  );
  const storage: KindleClippingsToolStorageInterface = {
    getLastSuccessfulParseTime: () =>
      Effect.promise(() =>
        store.evaluate((db) =>
          clippings.Effect.runPromise(db.getLastSuccessfulParseTime()),
        ),
      ),
    storeLastSuccessfulParseTime: (timestamp) =>
      store.evaluate(
        (db, input) => db.storeLastSuccessfulParseTime(input),
        timestamp,
      ),
    getLastImportState: () =>
      Effect.promise(() =>
        store.evaluate<StoredKindleClippingsImportState | null>((db) =>
          clippings.Effect.runPromise(db.getLastImportState()),
        ),
      ),
    saveLastImportState: (state) =>
      // Playwright's handle unwrapping recurses through nested import payloads.
      Effect.promise(() =>
        store.evaluate<void, unknown>(
          (db, input) =>
            clippings.Effect.runPromise(
              db.saveLastImportState(input as typeof state),
            ),
          state,
        ),
      ),
    deleteLastImportState: () =>
      Effect.promise(() =>
        store.evaluate((db) =>
          clippings.Effect.runPromise(db.deleteLastImportState()),
        ),
      ),
    getLastManualImportStartedAt: (userId) =>
      Effect.promise(() =>
        store.evaluate(
          (db, input) =>
            clippings.Effect.runPromise(db.getLastManualImportStartedAt(input)),
          userId,
        ),
      ),
    saveLastManualImportStartedAt: (params) =>
      Effect.promise(() =>
        store.evaluate(
          (db, input) =>
            clippings.Effect.runPromise(
              db.saveLastManualImportStartedAt(input),
            ),
          params,
        ),
      ),
  };
  return {
    storage,
    rows: () => page.evaluate(readRows),
    /** The browser then refuses the older database version of the Storage. */
    upgradeDatabase: () => page.evaluate(upgradeDatabase),
    /** The browser then refuses each new value in its local storage. */
    fillLocalStorage: () => page.evaluate(fillLocalStorage),
    close: () => page.close(),
  };
}
