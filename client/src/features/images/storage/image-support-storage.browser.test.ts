import { afterAll, beforeAll, expect, test } from "vitest";
import type { CachedImageFetcher } from "../utils/cached-image-fetcher";
import type { runCacheRead } from "@/features/core/utils/cache-read";
import { build } from "esbuild";
import { chromium, type Browser } from "playwright";
import type { ImageSupportStorage, CachedImage } from "./image-support-storage";

declare const cache: CachedImageFetcher;
declare const ownerSignal: AbortController;
declare const run: typeof runCacheRead;
declare const rows: () => Promise<CachedImage[]>;
declare const requests: string[];
declare const storage: ImageSupportStorage;
declare const image: CachedImage;
declare const connections: IDBDatabase[];

let browser: Browser;
let script: string;
beforeAll(async () => {
  const bundle = await build({
    stdin: {
      resolveDir: import.meta.dirname,
      contents: `
        import { ImageSupportStorage } from "./image-support-storage";
        import { MemoryLoggerService } from "@app/common/features/core/services/memory-logger-service";
        import { CachedImageFetcher } from "../utils/cached-image-fetcher";
        import { runCacheRead as run } from "@/features/core/utils/cache-read";
        import { ImageHttpService } from "../services/image-http-service";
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
        const requests = [];
        const ownerSignal = new AbortController();
        const httpService = new ImageHttpService({
          runtimeConfig: { mediaBaseUrl: location.origin },
          fetch: url => {
            requests.push(url);
            return fetch(data);
          },
        });
        const cache = new CachedImageFetcher({
          storage, httpService, getOwnerSignal: () => ownerSignal.signal,
        });
        const rows = () => new Promise((resolve, reject) => {
          const query = connections[0].transaction("images").objectStore("images").getAll();
          query.onsuccess = () => resolve(query.result);
          query.onerror = () => reject(query.error);
        });
        Object.assign(globalThis, { storage, image, connections, rows, run, cache, requests, ownerSignal });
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

test("each cancelled image read aborts its transaction and leaves the cache intact", async () => {
  const result = await check(async () => {
    await run(storage.cacheImage(image));
    const db = connections[0];
    const transaction = db.transaction.bind(db);
    const aborted: string[] = [];
    const rejected: boolean[] = [];
    for (const read of [
      storage.getCachedImage(image.url),
      storage.getCount(),
      storage.getOldestImages(1),
    ]) {
      const owner = new AbortController();
      db.transaction = (...args) => {
        const tx = transaction(...args);
        tx.addEventListener("abort", () => aborted.push(tx.mode));
        queueMicrotask(() => owner.abort());
        return tx;
      };
      rejected.push(
        await run<unknown>(read, owner.signal).then(
          () => false,
          (error) => error === owner.signal.reason,
        ),
      );
    }
    db.transaction = transaction;
    const cached = await rows();
    return {
      aborted,
      rejected,
      intact:
        cached.length === 1 &&
        cached[0].url === image.url &&
        cached[0].bytesBase64 === image.bytesBase64,
    };
  });
  expect(result).toEqual({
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
    const read = run(storage.getCount(), owner.signal);
    owner.abort();
    const released = await read.catch((error) => error === owner.signal.reason);
    const pending = connections.length === 0;
    await run(storage.cacheImage(image));
    const submitted = modes.slice();
    const cached = await rows();
    return {
      released,
      pending,
      modes: submitted,
      intact: cached.length === 1 && cached[0].url === image.url,
    };
  });
  expect(result).toEqual({
    intact: true,
    released: true,
    pending: true,
    modes: ["readwrite"],
  });
});

test("only the owner stops the shared lookup and a late miss cannot fetch or write", async () => {
  const result = await check(async () => {
    await run(storage.getCount());
    const db = connections[0];
    const transaction = db.transaction.bind(db);
    const started = Promise.withResolvers<void>();
    const aborted: string[] = [];
    db.transaction = (...args) => {
      const tx = transaction(...args);
      tx.addEventListener("abort", () => aborted.push(tx.mode));
      started.resolve();
      return tx;
    };
    const viewer = new AbortController();
    const first = cache.fetchImageCached(image, viewer.signal);
    const second = cache.fetchImageCached(image);
    await started.promise;
    viewer.abort();
    const released = await first.catch(
      (error) => error === viewer.signal.reason,
    );
    const pending = !aborted.length;
    db.transaction = transaction;
    ownerSignal.abort();
    const stopped = await second.catch(
      (error) => error === ownerSignal.signal.reason,
    );
    return {
      released,
      pending,
      stopped,
      aborted,
      requests,
      cached: await rows(),
    };
  });
  expect(result).toEqual({
    released: true,
    pending: true,
    stopped: true,
    aborted: ["readonly"],
    requests: [],
    cached: [],
  });
});

test("invalidation waits for the submitted put to commit before deleting the image", async () => {
  const result = await check(async () => {
    const writing = Promise.withResolvers<void>();
    const events: string[] = [];
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args) {
      const request = put.apply(this, args);
      this.transaction.addEventListener("complete", () =>
        events.push("commit"),
      );
      writing.resolve();
      return request;
    };
    const remove = IDBObjectStore.prototype.delete;
    IDBObjectStore.prototype.delete = function (key) {
      if (key === image.url) events.push("delete");
      return remove.call(this, key);
    };
    const read = cache.fetchImageCached(image);
    await writing.promise;
    const invalidation = cache.invalidateImage(image.url);
    const rejected = await read.catch((error) => error.name);
    await invalidation;
    return { rejected, events, cached: await rows() };
  });
  expect(result).toEqual({
    rejected: "AbortError",
    events: ["commit", "delete"],
    cached: [],
  });
});

test("a write that the browser does not store ends and keeps the other images", async () => {
  const result = await check(async () => {
    await run(storage.cacheImage(image));
    const { put } = IDBObjectStore.prototype;
    IDBObjectStore.prototype.put = function (...args) {
      const request = put.apply(this, args);
      request.addEventListener("success", () => this.transaction.abort());
      return request;
    };
    const ended = await Promise.race([
      run(
        storage.cacheImage({ ...image, url: "https://localhost/other" }),
      ).then(() => true),
      new Promise((resolve) => setTimeout(() => resolve(false), 1_000)),
    ]);
    return { ended, urls: (await rows()).map(({ url }) => url === image.url) };
  });
  expect(result).toEqual({ ended: true, urls: [true] });
});
