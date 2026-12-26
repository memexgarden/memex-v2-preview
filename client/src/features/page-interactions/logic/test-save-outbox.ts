import { Effect } from "effect";
import { build } from "esbuild";
import { chromium, type Browser } from "playwright";
import { afterAll, beforeAll, onTestFinished } from "vitest";
import type { BrowserStorageArea } from "@/features/local-storage/storage/types";
import type { SaveOutboxStorage } from "@/features/save-outbox/storage/save-outbox-storage";
import type {
  QueuedSaveRequest,
  SaveOutboxStorageInterface,
} from "@/features/save-outbox/storage/types";

// The first start of Chrome on a CI runner is slow. The first test file with a
// browser takes up to 20 s, and one start took more than 30 s. The files after
// it need about 1 s.
const BROWSER_START_TIMEOUT_MS = 120_000;
const BROWSER_CLOSE_TIMEOUT_MS = 30_000;
// The page script exports the Effect that runs the storage.
declare const outbox: { Effect: typeof Effect; localArea: BrowserStorageArea };
let browser: Browser;
let script: string;

beforeAll(async () => {
  const bundle = await build({
    stdin: {
      contents: `import { WebChromeLocalStorage } from "../../local-storage/storage/web-chrome-local-storage";
        export * from "../../save-outbox/storage/save-outbox-storage";
        export { Effect } from "effect";
        export const localArea = new WebChromeLocalStorage({ storage: localStorage });`,
      resolveDir: import.meta.dirname,
    },
    bundle: true,
    write: false,
    globalName: "outbox",
  });
  script = bundle.outputFiles[0].text;
  // The app tests run in a separate CI job from the Playwright browser install.
  browser = await chromium.launch({
    headless: true,
    channel: process.env.GITHUB_ACTIONS === "true" ? "chrome" : undefined,
  });
  // The first page of a cold browser can take longer than the limit of a test.
  const { page } = await openOutbox();
  await page.close();
}, BROWSER_START_TIMEOUT_MS);
afterAll(async () => browser?.close(), BROWSER_CLOSE_TIMEOUT_MS);

async function openOutbox() {
  // Each page gets a new browser context, including its own IndexedDB.
  const page = await browser.newPage();
  await page.route("**/*", (route) =>
    route.fulfill({ contentType: "text/html", body: "<!doctype html>" }),
  );
  await page.goto("https://outbox.test/");
  await page.addScriptTag({ content: script });
  const store = await page.evaluateHandle<SaveOutboxStorage>(
    "new outbox.SaveOutboxStorage({ getIndexedDB: () => indexedDB })",
  );
  return { page, store };
}

// A separate connection reads committed rows without claiming or leasing them.
async function readRows(): Promise<QueuedSaveRequest[]> {
  const databases = await indexedDB.databases();
  if (!databases.some(({ name }) => name === "save-outbox")) return [];
  return new Promise((resolve, reject) => {
    const open = indexedDB.open("save-outbox");
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const transaction = db.transaction("queued-save-requests", "readonly");
      const request = transaction.objectStore("queued-save-requests").getAll();
      transaction.oncomplete = () => resolve(request.result);
      transaction.onabort = () => reject(transaction.error);
      db.close();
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
      // The next smaller size can still fit.
    }
  }
}

const attempt = <A>(run: () => Promise<A>) =>
  Effect.tryPromise({ try: run, catch: (error) => error });

export function createOutbox() {
  let pending: ReturnType<typeof openOutbox> | undefined;
  const open = () => (pending ??= openOutbox());
  onTestFinished(async () => {
    if (pending) await (await pending).page.close();
  });
  const deletedIds: string[] = [];
  const reads: string[] = [];
  const storage: SaveOutboxStorageInterface = {
    enqueueSaveRequest: (params) =>
      attempt(async () => {
        const { store } = await open();
        // Playwright's handle unwrapping recurses through nested save payloads.
        return store.evaluate<QueuedSaveRequest, unknown>(
          (db, input) =>
            outbox.Effect.runPromise(
              db.enqueueSaveRequest(input as typeof params),
            ),
          params,
        );
      }),
    listAnnotationRequests: (params) =>
      attempt(async () => {
        const { store } = await open();
        return store.evaluate(
          (db, input) =>
            outbox.Effect.runPromise(db.listAnnotationRequests(input)),
          params,
        );
      }),
    claimSaveRequests: ({ isDue, resetsCounter, ...params }) =>
      attempt(async () => {
        const { page, store } = await open();
        reads.push(params.userId);
        // A function cannot enter the page, so it gets the IDs of the due rows
        // with the count to reset.
        const due = (await page.evaluate(readRows))
          .filter(isDue)
          .map((row) => ({ id: row.id, counter: resetsCounter?.(row) }));
        return store.evaluate(
          (db, input) =>
            outbox.Effect.runPromise(
              db.claimSaveRequests({
                ...input.params,
                isDue: (row) => input.due.some(({ id }) => id === row.id),
                resetsCounter: input.resets
                  ? (row) => input.due.find(({ id }) => id === row.id)!.counter!
                  : undefined,
              }),
            ),
          { params, due, resets: resetsCounter !== undefined },
        );
      }),
    getSaveRequest: (id) =>
      attempt(async () => {
        const { store } = await open();
        return store.evaluate<QueuedSaveRequest | undefined, string>(
          (db, input) => outbox.Effect.runPromise(db.getSaveRequest(input)),
          id,
        );
      }),
    markSaveRequestFailed: (params) =>
      attempt(async () => {
        const { store } = await open();
        await store.evaluate<void, unknown>(
          (db, input) =>
            outbox.Effect.runPromise(
              db.markSaveRequestFailed(input as typeof params),
            ),
          params,
        );
      }),
    deleteSaveRequest: (id, throwOnError) =>
      attempt(async () => {
        const { store } = await open();
        await store.evaluate(
          (db, input) =>
            outbox.Effect.runPromise(
              db.deleteSaveRequest(input.id, input.throwOnError),
            ),
          { id, throwOnError },
        );
        deletedIds.push(id);
      }),
    rewriteContentSaves: ({ rewrite, ...params }) =>
      attempt(async () => {
        const { page, store } = await open();
        // A function cannot enter the page, so it gets the results by payload.
        const rewrites = (await page.evaluate(readRows)).flatMap((row) => {
          if (row.functionName !== "save-content-entity") return [];
          const payload = rewrite(row.payload);
          return payload === row.payload
            ? []
            : [{ from: JSON.stringify(row.payload), payload }];
        });
        await store.evaluate((db, json) => {
          const input: {
            params: typeof params;
            rewrites: typeof rewrites;
          } = JSON.parse(json);
          return outbox.Effect.runPromise(
            db.rewriteContentSaves({
              ...input.params,
              rewrite: (payload) => {
                const match = input.rewrites.find(
                  ({ from }) => from === JSON.stringify(payload),
                );
                return match ? match.payload : payload;
              },
            }),
          );
        }, JSON.stringify({ params, rewrites }));
      }),
  };
  const localArea: BrowserStorageArea = {
    get: async (keys) => {
      const { page } = await open();
      return page.evaluate((input) => outbox.localArea.get(input), keys);
    },
    set: async (values) => {
      const { page } = await open();
      // Playwright's payload types recurse through nested drafts.
      await page.evaluate<void, unknown>(
        (input) => outbox.localArea.set(input as typeof values),
        values,
      );
    },
    remove: async (keys) => {
      const { page } = await open();
      await page.evaluate((input) => outbox.localArea.remove(input), keys);
    },
  };
  return {
    storage,
    localArea,
    /** Reads the stored text without the storage classes of the app. */
    localEntry: async (name: string): Promise<string | undefined> =>
      (await open()).page.evaluate(
        (suffix) =>
          Object.entries(localStorage).find(([key]) =>
            key.endsWith(suffix),
          )?.[1],
        name,
      ),
    /** The browser then refuses each new value in its local storage. */
    fillLocalStorage: async () =>
      (await open()).page.evaluate(fillLocalStorage),
    rows: async () => (await open()).page.evaluate(readRows),
    /** The browser then cannot open the database for this version of the app. */
    upgradeDatabase: async () =>
      (await open()).page.evaluate(
        () =>
          new Promise<void>((resolve, reject) => {
            const request = indexedDB.open("save-outbox", 1000);
            request.onerror = () => reject(request.error);
            request.onsuccess = () => {
              request.result.close();
              resolve();
            };
          }),
      ),
    /** The browser closes all connections, as when a user clears the site data. */
    clearDatabase: async () => {
      const { page } = await open();
      // The connection of the app is older, so its close event comes first.
      const closed = await page.evaluateHandle(
        () =>
          new Promise<{ event: Promise<void> }>((resolve, reject) => {
            const request = indexedDB.open("save-outbox");
            request.onerror = () => reject(request.error);
            request.onsuccess = () =>
              resolve({
                event: new Promise((done) => {
                  request.result.onclose = () => done();
                }),
              });
          }),
      );
      const devtools = await page.context().newCDPSession(page);
      await devtools.send("Storage.clearDataForOrigin", {
        origin: new URL(page.url()).origin,
        storageTypes: "indexeddb",
      });
      await closed.evaluate(({ event }) => event);
    },
    /** The browser then refuses each delete, so the real Storage fails. */
    refuseDeletes: async () =>
      (await open()).page.evaluate(() => {
        IDBObjectStore.prototype.delete = () => {
          throw new Error("storage is closed");
        };
      }),
    deletedIds,
    reads,
  };
}
