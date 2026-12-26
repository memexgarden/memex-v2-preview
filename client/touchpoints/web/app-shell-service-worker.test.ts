import { describe, expect, it, vi } from "vitest";
import workerSource from "./app-shell-service-worker.js?raw";

const ORIGIN = "https://memex.example";
const RUNTIME_CONFIG_CACHE = "memex-app-runtime-config-v1";

class FakeCache {
  readonly entries = new Map<string, Response>();

  async match(request: Request | string) {
    const url = typeof request === "string" ? request : request.url;
    return this.entries.get(new URL(url, ORIGIN).toString())?.clone();
  }

  async put(request: Request | string, response: Response) {
    const url = typeof request === "string" ? request : request.url;
    this.entries.set(new URL(url, ORIGIN).toString(), response);
  }

  async delete(request: Request | string) {
    const url = typeof request === "string" ? request : request.url;
    return this.entries.delete(new URL(url, ORIGIN).toString());
  }
}

class FakeCacheStorage {
  readonly caches = new Map<string, FakeCache>();

  async open(name: string) {
    let cache = this.caches.get(name);
    if (!cache) {
      cache = new FakeCache();
      this.caches.set(name, cache);
    }
    return cache;
  }

  async match(
    request: Request | string,
    options?: { cacheName?: string },
  ): Promise<Response | undefined> {
    const names = options?.cacheName
      ? [options.cacheName]
      : [...this.caches.keys()];
    for (const name of names) {
      const response = await this.caches.get(name)?.match(request);
      if (response) {
        return response;
      }
    }
    return undefined;
  }

  async keys() {
    return [...this.caches.keys()];
  }

  async delete(name: string) {
    return this.caches.delete(name);
  }
}

type FetchListener = (event: {
  request: Request;
  respondWith: (response: Promise<Response>) => void;
  waitUntil: (promise: Promise<unknown>) => void;
}) => void;

function sameOriginResponse(
  body: string,
  init: ResponseInit = {
    status: 200,
    headers: { "Content-Type": "text/javascript; charset=utf-8" },
  },
): Response {
  const response = new Response(body, init);
  Object.defineProperty(response, "type", { value: "basic" });
  return response;
}

function loadWorker(
  fetchImpl: () => Promise<Response>,
  cacheStorage = new FakeCacheStorage(),
) {
  const listeners = new Map<string, FetchListener>();
  const self = {
    location: { origin: ORIGIN },
    addEventListener: (type: string, listener: FetchListener) => {
      listeners.set(type, listener);
    },
    registration: { unregister: vi.fn() },
    clients: { claim: vi.fn() },
    skipWaiting: vi.fn(),
  };
  const fetchMock = vi.fn(fetchImpl);
  // The worker is a classic script that reads these as globals.
  new Function("self", "caches", "fetch", workerSource)(
    self,
    cacheStorage,
    fetchMock,
  );

  const dispatchFetch = (url: string, mode?: "navigate") => {
    const request = new Request(url);
    // Only a browser can make a navigation request.
    if (mode) Object.defineProperty(request, "mode", { value: mode });
    let response: Promise<Response> | undefined;
    const waits: Promise<unknown>[] = [];
    listeners.get("fetch")?.({
      request,
      respondWith: (value) => {
        response = value;
      },
      waitUntil: (promise) => {
        waits.push(promise);
      },
    });
    return { response, waits };
  };

  return { cacheStorage, dispatchFetch, fetchMock };
}

async function cachedBody(cacheStorage: FakeCacheStorage) {
  const response = await cacheStorage.match(`${ORIGIN}/runtime-config.js`, {
    cacheName: RUNTIME_CONFIG_CACHE,
  });
  return response?.text();
}

describe("app-shell service worker /runtime-config.js", () => {
  it("fetches past the HTTP cache and caches the config on a cold load", async () => {
    const { cacheStorage, dispatchFetch, fetchMock } = loadWorker(async () =>
      sameOriginResponse("config-1"),
    );

    const { response } = dispatchFetch(`${ORIGIN}/runtime-config.js`);

    expect(await (await response)?.text()).toBe("config-1");
    expect(fetchMock).toHaveBeenCalledWith(expect.any(Request), {
      cache: "no-store",
    });
    expect(await cachedBody(cacheStorage)).toBe("config-1");
  });

  it("serves the cached config at once and refreshes it in the background", async () => {
    let resolveNetwork: (response: Response) => void = () => {};
    const { cacheStorage, dispatchFetch } = loadWorker(async () =>
      sameOriginResponse("config-1"),
    );
    await dispatchFetch(`${ORIGIN}/runtime-config.js`).response;

    const pending = new Promise<Response>((resolveResponse) => {
      resolveNetwork = resolveResponse;
    });
    const second = loadWorker(() => pending, cacheStorage);
    const { response, waits } = second.dispatchFetch(
      `${ORIGIN}/runtime-config.js`,
    );

    expect(await (await response)?.text()).toBe("config-1");
    expect(waits).toHaveLength(1);

    resolveNetwork(sameOriginResponse("config-2"));
    await Promise.all(waits);
    expect(await cachedBody(cacheStorage)).toBe("config-2");
  });

  it("keeps serving the cached config when the network fails", async () => {
    const { cacheStorage, dispatchFetch } = loadWorker(async () =>
      sameOriginResponse("config-1"),
    );
    await dispatchFetch(`${ORIGIN}/runtime-config.js`).response;

    const offline = loadWorker(async () => {
      throw new TypeError("Failed to fetch");
    }, cacheStorage);
    const { response, waits } = offline.dispatchFetch(
      `${ORIGIN}/runtime-config.js`,
    );

    expect(await (await response)?.text()).toBe("config-1");
    await expect(Promise.all(waits)).resolves.toBeDefined();
    expect(await cachedBody(cacheStorage)).toBe("config-1");
  });

  it("does not cache error or non-JavaScript responses", async () => {
    const { cacheStorage, dispatchFetch } = loadWorker(async () =>
      sameOriginResponse("missing", { status: 404 }),
    );
    await dispatchFetch(`${ORIGIN}/runtime-config.js`).response;
    expect(await cachedBody(cacheStorage)).toBeUndefined();

    const html = loadWorker(
      async () =>
        sameOriginResponse("<html></html>", {
          status: 200,
          headers: { "Content-Type": "text/html" },
        }),
      cacheStorage,
    );
    await html.dispatchFetch(`${ORIGIN}/runtime-config.js`).response;
    expect(await cachedBody(cacheStorage)).toBeUndefined();
  });

  it("leaves cross-origin runtime configs to the network", () => {
    const { dispatchFetch } = loadWorker(async () =>
      sameOriginResponse("config-1"),
    );

    const { response } = dispatchFetch(
      "https://other.example/runtime-config.js",
    );

    expect(response).toBeUndefined();
  });
});

describe("app-shell service worker with a cache that the browser cannot read", () => {
  it.each([
    { path: "/dashboard", mode: "navigate" as const },
    { path: "/mobile-saved-page/", mode: "navigate" as const },
    { path: "/assets/app-1.js" },
    { path: "/runtime-config.js" },
    { path: "/public/files/logo.svg" },
  ])("loads $path from the network", async ({ path, mode }) => {
    const report = vi.spyOn(console, "error").mockReturnValue();
    const cacheStorage = new FakeCacheStorage();
    const unreadable = async () => {
      throw new DOMException("Internal error", "UnknownError");
    };
    cacheStorage.match = unreadable;
    cacheStorage.open = unreadable;
    const { dispatchFetch } = loadWorker(
      async () => sameOriginResponse("from the network"),
      cacheStorage,
    );

    const { response, waits } = dispatchFetch(`${ORIGIN}${path}`, mode);

    expect(await (await response)?.text()).toBe("from the network");
    await Promise.allSettled(waits);
    expect(report).toHaveBeenCalledWith(
      "App shell cache is unreadable",
      expect.any(DOMException),
    );
    report.mockRestore();
  });
});
