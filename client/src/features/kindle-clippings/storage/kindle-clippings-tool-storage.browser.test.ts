import { afterAll, beforeAll, expect, test } from "vitest";
import type { MemoryLoggerService } from "@app/common/features/core/services/memory-logger-service";
import type { RemoteClient } from "@/features/web-extension-rpc/utils/web-extension-rpc";
import { build } from "esbuild";
import { chromium, type Browser } from "playwright";
import type { KindleClippingsToolBackgroundRemoteInterface } from "../logic/types";
import type { StoredKindleClippingsImportState } from "./types";

declare const connect: (getIndexedDB?: () => IDBFactory | undefined) => {
  client: RemoteClient<{
    kindle: KindleClippingsToolBackgroundRemoteInterface;
  }>;
  logger: MemoryLoggerService;
  background: { cleanup(): Promise<void> };
};
declare const state: Omit<StoredKindleClippingsImportState, "id">;
/** The stored rows, read from IndexedDB without the Storage. */
declare const rows: () => Promise<
  { id: string; savedAt?: number; startedAt?: number }[]
>;

let browser: Browser;
let script: string;
beforeAll(async () => {
  const bundle = await build({
    stdin: {
      resolveDir: import.meta.dirname,
      contents: `
        import { KindleClippingsToolStorage } from "./kindle-clippings-tool-storage";
        import { KindleClippingsToolBackgroundLogic } from "../logic/kindle-clippings-tool-background-logic";
        import { MemoryLoggerService } from "@app/common/features/core/services/memory-logger-service";
        import { WebChromeLocalStorage } from "@/features/local-storage/storage/web-chrome-local-storage";
        import { createRpcClient, createRpcServer } from "@/features/web-extension-rpc/utils/web-extension-rpc";
        import { DirectRpcTransport } from "@/features/web-extension-rpc/utils/transports/direct";
        const connect = (getIndexedDB = () => indexedDB) => {
          const logger = new MemoryLoggerService();
          const background = new KindleClippingsToolBackgroundLogic({
            kindleClippingsStorage: new KindleClippingsToolStorage({
              storage: new WebChromeLocalStorage({ storage: localStorage }),
              getIndexedDB,
              logger,
            }),
          });
          const transport = new DirectRpcTransport();
          createRpcServer(transport, { kindle: background });
          return { client: createRpcClient(transport), logger, background };
        };
        const state = {
          savedAt: Date.now(), sourceText: "", filename: null, format: "csv",
          shouldEnrich: false, dateFilterFromPreset: "beginning",
          dateFilterToPreset: "today", lastSuccessfulParseAt: null,
          parsed: { books: [], highlights: [], rawBlockCount: 0, parsedBlockCount: 0 }, bookMetadata: [],
          selectedBookKey: null, query: "", notice: null,
        };
        const rows = () => new Promise((resolve, reject) => {
          const opened = indexedDB.open("kindle-clippings-tool-import-state");
          opened.onerror = () => reject(opened.error);
          opened.onsuccess = () => {
            const query = opened.result.transaction("imports").objectStore("imports").getAll();
            query.onerror = () => reject(query.error);
            query.onsuccess = () => {
              opened.result.close();
              resolve(query.result);
            };
          };
        });
        Object.assign(globalThis, { connect, state, rows });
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

async function check<T>(operation: () => Promise<T>) {
  const page = await browser.newPage();
  try {
    await page.route("**/*", (route) =>
      route.fulfill({ body: "<html></html>", contentType: "text/html" }),
    );
    await page.goto("https://localhost/");
    await page.addScriptTag({ content: script });
    return await page.evaluate(operation);
  } finally {
    await page.close();
  }
}

test("a viewer that leaves aborts its import read and keeps the stored rows", async () => {
  const result = await check(async () => {
    const { client, logger } = connect();
    await client.kindle.saveLastImportState(state);
    await client.kindle.saveLastManualImport({
      userId: "a",
      startedAt: 7,
      skippedBookKeys: ["skipped"],
    });
    const before = await rows();
    const transaction = IDBDatabase.prototype.transaction;
    const aborted: string[] = [];
    const rejected: boolean[] = [];
    for (const method of [
      "getLastImportState",
      "getLastManualImport",
    ] as const) {
      const viewer = new AbortController();
      IDBDatabase.prototype.transaction = function (...args) {
        const tx = transaction.apply(this, args);
        tx.addEventListener("abort", () => aborted.push(tx.mode));
        queueMicrotask(() => viewer.abort());
        return tx;
      };
      rejected.push(
        await client({ signal: viewer.signal })
          .kindle[method]("a")
          .then(
            () => false,
            (error: unknown) => error === viewer.signal.reason,
          ),
      );
    }
    IDBDatabase.prototype.transaction = transaction;
    return {
      aborted,
      rejected,
      errors: logger.entries.length,
      ids: before.map(({ id }) => id),
      intact: JSON.stringify(await rows()) === JSON.stringify(before),
      lastImport: await client.kindle.getLastManualImport("a"),
    };
  });
  expect(result).toEqual({
    aborted: ["readonly", "readonly"],
    rejected: [true, true],
    errors: 0,
    ids: ["last-import", "last-manual-import-started-at:a"],
    intact: true,
    lastImport: { startedAt: 7, skippedBookKeys: ["skipped"] },
  });
});

test("a closed background stops a read and finishes an accepted save", async () => {
  const result = await check(async () => {
    const { client, background } = connect();
    await client.kindle.saveLastManualImport({
      userId: "a",
      startedAt: 7,
      skippedBookKeys: ["skipped"],
    });
    const read = client.kindle.getLastManualImport("a").then(
      () => "read",
      () => "stopped",
    );
    const save = client.kindle.saveLastImportState(state);
    await background.cleanup();
    await save;
    return {
      read: await read,
      saved: (await rows()).some(
        ({ id, savedAt }) => id === "last-import" && savedAt === state.savedAt,
      ),
    };
  });
  expect(result).toEqual({ read: "stopped", saved: true });
});

test("a viewer does not wait for a slow parse time read", async () => {
  const result = await check(async () => {
    const { client } = connect();
    await client.kindle.storeLastSuccessfulParseTime(9);
    const viewer = new AbortController();
    const read = client({ signal: viewer.signal })
      .kindle.getLastSuccessfulParseTime()
      .then(
        () => false,
        (error: unknown) => error === viewer.signal.reason,
      );
    viewer.abort();
    return {
      released: await read,
      stored: await client.kindle.getLastSuccessfulParseTime(),
    };
  });
  expect(result).toEqual({ released: true, stored: 9 });
});

test("a failed read gives null and only a real failure is logged", async () => {
  const result = await check(async () => {
    const missing = connect(() => undefined);
    const none = await missing.client.kindle.getLastImportState();
    // A newer database version makes the real open request fail.
    await new Promise<void>((resolve, reject) => {
      const newer = indexedDB.open("kindle-clippings-tool-import-state", 2);
      newer.onsuccess = () => {
        newer.result.close();
        resolve();
      };
      newer.onerror = () => reject(newer.error);
    });
    const broken = connect();
    const values = [
      await broken.client.kindle.getLastImportState(),
      await broken.client.kindle.getLastManualImport("a"),
    ];
    return {
      none,
      silent: missing.logger.entries.length === 0,
      values,
      failedIds: broken.logger.entries.map(({ fields }) => fields?.id),
    };
  });
  expect(result).toEqual({
    none: null,
    silent: true,
    values: [null, null],
    failedIds: ["last-import", "last-manual-import-started-at:a"],
  });
});

test("an aborted write ends the save of the import start and is logged once", async () => {
  const result = await check(async () => {
    const { client, logger } = connect();
    await client.kindle.saveLastManualImport({
      userId: "a",
      startedAt: 7,
      skippedBookKeys: ["skipped"],
    });
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args) {
      const request = put.apply(this, args);
      request.addEventListener("success", () => this.transaction.abort());
      return request;
    };
    const ended = await Promise.race([
      client.kindle
        .saveLastManualImport({
          userId: "a",
          startedAt: 8,
          skippedBookKeys: [],
        })
        .then(() => true),
      new Promise((resolve) => setTimeout(resolve, 3_000, false)),
    ]);
    IDBObjectStore.prototype.put = put;
    return {
      ended,
      logged: logger.entries.map(({ message }) => message),
      lastImport: await client.kindle.getLastManualImport("a"),
    };
  });
  expect(result).toEqual({
    ended: true,
    logged: ["Failed to save Kindle clipping manual import watermark"],
    lastImport: { startedAt: 7, skippedBookKeys: ["skipped"] },
  });
});
