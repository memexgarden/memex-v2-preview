import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { build } from "esbuild";
import { chromium, type Browser } from "playwright";
import type { ImageSupportStorage, CachedImage } from "./image-support-storage";

declare const storage: ImageSupportStorage;
declare const image: CachedImage;
declare const connections: IDBDatabase[];

let browser: Browser;
let script: string;
before(async () => {
  const bundle = await build({
    stdin: {
      resolveDir: import.meta.dirname,
      contents: `
        import { ImageSupportStorage } from "./image-support-storage";
        import { MemoryLoggerService } from "@app/common/features/core/services/memory-logger-service";
        const connections = [];
        const open = indexedDB.open.bind(indexedDB);
        indexedDB.open = (...args) => {
          const request = open(...args);
          request.addEventListener("success", () => connections.push(request.result));
          return request;
        };
        const storage = new ImageSupportStorage({
          logger: new MemoryLoggerService(),
          getIndexedDBFactory: () => indexedDB,
          fetch,
        });
        const data = document.createElement("canvas").toDataURL();
        const image = {
          url: location.href,
          mimeType: data.slice(5, data.indexOf(";")),
          bytesBase64: data.split(",")[1],
          lastAccessed: Date.now(),
        };
        Object.assign(globalThis, { storage, image, connections });
      `,
    },
    tsconfig: new URL("../../../../tsconfig.json", import.meta.url).pathname,
    bundle: true,
    write: false,
  });
  script = bundle.outputFiles[0].text;
  browser = await chromium.launch({ headless: true });
});
after(() => browser?.close());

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

test("each cancelled image read aborts its transaction and leaves the cache intact", async () => {
  const result = await check(async () => {
    await storage.cacheImage(image);
    const db = connections[0];
    const transaction = db.transaction.bind(db);
    const aborted: string[] = [];
    const rejected: boolean[] = [];
    for (const read of [
      (signal: AbortSignal) => storage.getCachedImage(image.url, signal),
      (signal: AbortSignal) => storage.getCount(signal),
      (signal: AbortSignal) => storage.getOldestImages(1, signal),
    ]) {
      const owner = new AbortController();
      db.transaction = (...args) => {
        const tx = transaction(...args);
        tx.addEventListener("abort", () => aborted.push(tx.mode));
        queueMicrotask(() => owner.abort());
        return tx;
      };
      rejected.push(
        await read(owner.signal).then(
          () => false,
          (error) => error === owner.signal.reason,
        ),
      );
    }
    db.transaction = transaction;
    const cached = await storage.getOldestImages(1);
    return { aborted, rejected, intact: cached[0]?.url === image.url };
  });
  assert.deepEqual(result, {
    aborted: ["readonly", "readonly", "readonly"],
    rejected: [true, true, true],
    intact: true,
  });
});

test("a cancelled wait for open cannot start a transaction after open succeeds", async () => {
  const result = await check(async () => {
    const owner = new AbortController();
    const modes: string[] = [];
    const transaction = IDBDatabase.prototype.transaction;
    IDBDatabase.prototype.transaction = function (...args) {
      const tx = transaction.apply(this, args);
      modes.push(tx.mode);
      return tx;
    };
    const read = storage.getCount(owner.signal);
    owner.abort();
    const released = await read.catch((error) => error === owner.signal.reason);
    const pending = connections.length === 0;
    await storage.cacheImage(image);
    return { released, pending, modes };
  });
  assert.deepEqual(result, {
    released: true,
    pending: true,
    modes: ["readwrite"],
  });
});
