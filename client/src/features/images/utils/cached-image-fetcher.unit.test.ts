import { MemoryLoggerService } from "@app/common/features/core/services/memory-logger-service";
import { createAppRuntimeConfig } from "@/features/core/live/create-app-runtime-config";
import { describe, expect, it, vi } from "vitest";
import { ImageHttpService } from "../services/image-http-service";
import { ImageSupportStorage } from "../storage/image-support-storage";
import { CachedImageFetcher } from "./cached-image-fetcher";

const url = "https://en.wikipedia.org/favicon.ico";

function setup() {
  const session = { uid: crypto.randomUUID() };
  const runtimeConfig = {
    ...createAppRuntimeConfig(),
    mediaBaseUrl: "http://localhost/api/v1/storage/object/public",
  };
  const gate = Promise.withResolvers<Response>();
  const started = Promise.withResolvers<void>();
  const fetch = vi.fn<typeof globalThis.fetch>(() => {
    started.resolve();
    return gate.promise;
  });
  const httpService = new ImageHttpService({
    runtimeConfig,
    fetch,
    getCurrentUser: async () => session,
    refreshIdToken: async () => ({ accessToken: crypto.randomUUID() }),
  });
  const storage = new ImageSupportStorage({
    getIndexedDBFactory: () => undefined,
    fetch,
    createUploadRequest: undefined,
    logger: new MemoryLoggerService(),
  });
  const owner = new AbortController();
  const cache = new CachedImageFetcher({
    storage,
    httpService,
    getOwnerSignal: () => owner.signal,
  });
  return {
    cache,
    storage,
    owner,
    gate,
    started: started.promise,
    fetch,
    session,
    runtimeConfig,
  };
}

describe("shared image fetches", () => {
  it("stops one wait without cancelling the other reader", async () => {
    const { cache, gate, started, fetch } = setup();
    const viewer = new AbortController();
    const first = cache.fetchImageCached({ url }, viewer.signal);
    const second = cache.fetchImageCached({ url });
    await started;
    viewer.abort();
    expect(fetch.mock.calls[0][1]?.signal?.aborted).toBe(false);
    await expect(first).rejects.toBe(viewer.signal.reason);
    gate.resolve(new Response());
    await second;
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("interrupts a fetch on invalidation and permits a new read before the first finishes", async () => {
    const { cache, gate, started, fetch } = setup();
    const first = cache.fetchImageCached({ url });
    await started;
    const rejection = expect(first).rejects.toMatchObject({
      name: "AbortError",
    });
    await cache.invalidateImage(url);
    expect(fetch.mock.calls[0][1]?.signal?.aborted).toBe(true);
    await rejection;
    fetch.mockResolvedValueOnce(new Response());
    await cache.fetchImageCached({ url });
    gate.reject(new TypeError());
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("remembers a shared failure until an explicit retry succeeds", async () => {
    const { cache, gate, started, fetch } = setup();
    const first = cache.fetchImageCached({ url });
    const second = cache.fetchImageCached({ url });
    await started;
    gate.reject(new TypeError());
    const [a, b] = await Promise.allSettled([first, second]);
    expect(a.status).toBe("rejected");
    expect(b.status).toBe("rejected");
    await expect(cache.fetchImageCached({ url })).rejects.toThrow();
    expect(fetch).toHaveBeenCalledTimes(1);
    fetch.mockResolvedValueOnce(new Response());
    await cache.fetchImageCached({ url, bypassRecentFailure: true });
    fetch.mockResolvedValueOnce(new Response());
    await cache.fetchImageCached({ url });
    expect(fetch).toHaveBeenCalledTimes(3);
  });
  it("discards private bytes after an account change without caching an access failure", async () => {
    const { cache, gate, started, fetch, session, runtimeConfig } = setup();
    const uid = session.uid;
    const privateUrl =
      runtimeConfig.mediaBaseUrl + "/images/" + uid + "/favicon.ico";
    const first = cache.fetchImageCached({ url: privateUrl });
    await started;
    session.uid = crypto.randomUUID();
    gate.resolve(new Response());
    await expect(first).rejects.toMatchObject({ errorCode: "ACCOUNT_CHANGED" });
    session.uid = uid;
    fetch.mockResolvedValueOnce(new Response());
    await cache.fetchImageCached({ url: privateUrl });
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});

describe("image cache read ownership", () => {
  it("keeps the storage read until the owner stops and ignores a late miss", async () => {
    const { cache, storage, owner, fetch } = setup();
    const started = Promise.withResolvers<AbortSignal | undefined>();
    const pending = Promise.withResolvers<null>();
    vi.spyOn(storage, "getCachedImage").mockImplementation((_url, signal) => {
      started.resolve(signal);
      return pending.promise;
    });
    const viewer = new AbortController();
    const first = cache.fetchImageCached({ url }, viewer.signal);
    const second = cache.fetchImageCached({ url });
    const signal = await started.promise;
    viewer.abort();
    await expect(first).rejects.toBe(viewer.signal.reason);
    expect(signal?.aborted).toBe(false);
    owner.abort();
    await expect(second).rejects.toBe(owner.signal.reason);
    expect(signal?.aborted).toBe(true);
    pending.resolve(null);
    await pending.promise;
    expect(fetch).not.toHaveBeenCalled();
  });

  it("waits for a submitted put before invalidation deletes the image", async () => {
    const { cache, storage, gate } = setup();
    const writing = Promise.withResolvers<void>();
    const commit = Promise.withResolvers<void>();
    vi.spyOn(storage, "cacheImage").mockImplementation(() => {
      writing.resolve();
      return commit.promise;
    });
    const remove = vi.spyOn(storage, "deleteImage");
    gate.resolve(new Response());
    const read = cache.fetchImageCached({ url });
    await writing.promise;
    const invalidation = cache.invalidateImage(url);
    await expect(read).rejects.toMatchObject({ name: "AbortError" });
    expect(remove).not.toHaveBeenCalledWith(url);
    commit.resolve();
    await invalidation;
    expect(remove).toHaveBeenCalledWith(url);
  });
});
