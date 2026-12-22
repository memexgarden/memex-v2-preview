import { describe, expect, it } from "vitest";
import {
  MANIFEST_URL,
  openCache,
  publishRuntime,
} from "./test-fixtures/content-script-cache-harness";

const MODES = [
  { name: "production", params: {} },
  { name: "development", params: { isProduction: false } },
  { name: "network-only", params: { mode: "network-only" as const } },
];

describe.each(MODES)(
  "MobileContentScriptBackgroundLogic drawer stage in $name mode",
  ({ params }) => {
    it("puts the entry chunks in front of the drawer script", async () => {
      const { cache, server, errors } = openCache(params);
      const runtime = publishRuntime(server, "v1");
      await cache.refreshIfStale("manual");
      expect(await cache.getReadyStageSource("drawer", "v1")).toBeNull();

      await cache.ensureStageReady("drawer", "v1");
      const expected = [runtime.chunks["assets/entry.js"], runtime.drawer].join(
        "\n",
      );
      expect(await cache.getReadyStageSource("drawer", "v1")).toBe(expected);
      expect(await cache.getReadyStageSource("drawer")).toBe(expected);
      expect(errors).toEqual([]);

      // Everything is ready now, so nothing downloads twice.
      const requests = server.requests.length;
      await cache.ensureStageReady("drawer", "v1");
      expect(server.requests).toHaveLength(requests);
    });

    it("downloads the drawer and its chunks one time for callers at the same time", async () => {
      const { cache, server } = openCache(params);
      const runtime = publishRuntime(server, "v1");
      await cache.refreshIfStale("manual");
      const release = server.hold(runtime.urls.chunk("assets/entry.js"));
      const both = Promise.all([
        cache.getDrawerChunksSource(["assets/entry.js"], "v1"),
        cache.getDrawerChunksSource(["assets/entry.js"], "v1"),
      ]);
      await Promise.resolve();
      release();
      const entry = runtime.chunks["assets/entry.js"];
      expect(await both).toEqual([entry, entry]);
      expect(server.requestsFor(runtime.urls.chunk("assets/entry.js"))).toBe(1);
    });

    it("answers the requested chunks in order and each one once", async () => {
      const { cache, server } = openCache(params);
      const { chunks } = publishRuntime(server, "v1");
      await cache.refreshIfStale("manual");
      expect(
        await cache.getDrawerChunksSource(
          ["assets/search.js", "assets/notes.js", "assets/search.js"],
          "v1",
        ),
      ).toBe(
        [chunks["assets/search.js"], chunks["assets/notes.js"]].join("\n"),
      );
    });

    it("refuses chunk ids that the manifest does not list", async () => {
      const { cache, server } = openCache(params);
      publishRuntime(server, "v1");
      await cache.refreshIfStale("manual");
      const requests = server.requests.length;
      for (const id of ["assets/other.js", "constructor", "__proto__"]) {
        await expect(cache.getDrawerChunksSource([id], "v1")).rejects.toThrow(
          `Mobile sidebar runtime v1 has no chunk ${id}`,
        );
      }
      expect(server.requests).toHaveLength(requests);
    });

    it("refuses a damaged chunk and downloads it again on the next request", async () => {
      const { cache, server } = openCache(params);
      const runtime = publishRuntime(server, "v1");
      await cache.refreshIfStale("manual");
      const url = runtime.urls.chunk("assets/notes.js");
      server.serve(url, "damaged()");
      await expect(
        cache.getDrawerChunksSource(["assets/notes.js"], "v1"),
      ).rejects.toThrow("Mobile sidebar script hash did not match manifest");
      server.serve(url, runtime.chunks["assets/notes.js"]);
      expect(await cache.getDrawerChunksSource(["assets/notes.js"], "v1")).toBe(
        runtime.chunks["assets/notes.js"],
      );
    });
  },
);

describe("MobileContentScriptBackgroundLogic drawer stage on disk", () => {
  it("keeps the drawer and its chunks for the next start", async () => {
    const { cache, server, disk } = openCache();
    const runtime = publishRuntime(server, "v1");
    await cache.refreshIfStale("manual");
    await cache.ensureStageReady("drawer");

    const restarted = openCache({ disk });
    await restarted.cache.ensureStageReady("drawer", "v1");
    expect(await restarted.cache.getReadyStageSource("drawer", "v1")).toBe(
      [runtime.chunks["assets/entry.js"], runtime.drawer].join("\n"),
    );
    expect(restarted.server.requests).toEqual([]);
  });

  it("downloads an evicted drawer script again", async () => {
    const { cache, server, disk } = openCache();
    const runtime = publishRuntime(server, "v1");
    await cache.refreshIfStale("manual");
    await cache.ensureStageReady("drawer");
    disk.evict(runtime.drawer);

    expect(await cache.getReadyStageSource("drawer", "v1")).toBeNull();
    await cache.ensureStageReady("drawer", "v1");
    expect(await cache.getReadyStageSource("drawer", "v1")).toContain(
      runtime.drawer,
    );
    expect(server.requestsFor(runtime.urls.drawer)).toBe(2);
  });

  it("downloads an unreadable chunk again, also when its file exists", async () => {
    const { cache, server, disk } = openCache();
    const runtime = publishRuntime(server, "v1");
    const id = "assets/notes.js";
    await cache.refreshIfStale("manual");
    await cache.getDrawerChunksSource([id], "v1");
    for (const [uri, contents] of disk.files) {
      if (contents === runtime.chunks[id]) disk.files.set(uri, "");
    }
    await expect(cache.getDrawerChunksSource([id], "v1")).rejects.toThrow(
      "Mobile sidebar drawer chunk source unavailable",
    );
    expect(await cache.getDrawerChunksSource([id], "v1")).toBe(
      runtime.chunks[id],
    );
    await cache.getDrawerChunksSource([id], "v1");
    expect(server.requestsFor(runtime.urls.chunk(id))).toBe(2);
  });

  it("keeps the downloaded drawer when the same version gets a new core script", async () => {
    const { cache, server } = openCache();
    const runtime = publishRuntime(server, "v1");
    await cache.refreshIfStale("manual");
    await cache.ensureStageReady("drawer");
    const { manifest } = runtime;
    const coreUrl = `${runtime.urls.core}?rebuilt`;
    server.serve(coreUrl, "rebuiltCore()");
    manifest.stages!.core = { scriptUrl: coreUrl };
    server.serve(MANIFEST_URL, JSON.stringify(manifest));
    await cache.refreshIfStale("manual");

    expect(await cache.getReadySource()).toBe("rebuiltCore()");
    await cache.ensureStageReady("drawer", "v1");
    expect(await cache.getReadyStageSource("drawer", "v1")).toContain(
      runtime.drawer,
    );
    expect(server.requestsFor(runtime.urls.drawer)).toBe(1);
  });

  it("fails a drawer download whose version was dropped meanwhile", async () => {
    const { cache, server } = openCache();
    const first = publishRuntime(server, "v1");
    await cache.refreshIfStale("manual");
    const release = server.hold(first.urls.drawer);
    const download = cache.ensureStageReady("drawer", "v1");
    const failure = expect(download).rejects.toThrow(
      "Mobile sidebar runtime changed during drawer download",
    );
    publishRuntime(server, "v2");
    await cache.refreshIfStale("manual");
    publishRuntime(server, "v3");
    await cache.refreshIfStale("manual");
    release();
    await failure;
  });
});

describe("MobileContentScriptBackgroundLogic in network-only mode", () => {
  const mode = "network-only" as const;

  it("keeps the runtime in memory and replaces it on a new version", async () => {
    const { cache, server, disk, readyVersions } = openCache({ mode });
    const first = publishRuntime(server, "v1");
    expect(await cache.getReadyRuntime()).toBeNull();
    await cache.refreshIfStale("page-open");
    await cache.refreshIfStale("page-open");
    expect(server.requestsFor(MANIFEST_URL)).toBe(2);
    expect(server.requestsFor(first.urls.core)).toBe(1);

    await cache.ensureStageReady("drawer", "v1");
    const second = publishRuntime(server, "v2");
    await cache.refreshIfStale("page-open");
    expect(await cache.getReadyRuntime()).toEqual({
      source: second.core,
      version: "v2",
    });
    expect(await cache.getReadyRuntimeVersion()).toBe("v2");
    expect(readyVersions).toEqual(["v1", "v2"]);
    expect(await cache.getReadyStageSource("drawer", "v1")).toBeNull();
    expect(await cache.getReadyStageSource("drawer", "v2")).toBeNull();
    await expect(cache.ensureStageReady("drawer", "v1")).rejects.toThrow(
      "Mobile sidebar runtime has no drawer stage",
    );
    await cache.ensureStageReady("drawer", "v2");
    expect(await cache.getReadyStageSource("drawer", "v2")).toBe(
      [second.chunks["assets/entry.js"], second.drawer].join("\n"),
    );
    // A page that still runs v1 does not get the drawer of v2.
    expect(await cache.getReadyStageSource("drawer", "v1")).toBeNull();
    expect(disk.items.size + disk.files.size).toBe(0);

    // A replaced version leaves nothing behind in memory.
    publishRuntime(server, "v1");
    await cache.refreshIfStale("page-open");
    await cache.ensureStageReady("drawer", "v1");
    expect(server.requestsFor(first.urls.chunk("assets/entry.js"))).toBe(2);
  });

  it("reports a failed refresh and keeps the version that runs", async () => {
    const { cache, server, errors } = openCache({ mode });
    const runtime = publishRuntime(server, "v1");
    await cache.refreshIfStale("page-open");
    server.remove(MANIFEST_URL);
    await cache.refreshIfStale("page-open");
    expect(errors).toEqual([
      "mobile-sidebar-runtime-cache:refresh-network-only: Mobile sidebar manifest fetch failed: 404",
    ]);
    expect(await cache.getReadySource()).toBe(runtime.core);
  });

  it("fails a drawer download when the runtime changed meanwhile", async () => {
    const { cache, server } = openCache({ mode });
    const first = publishRuntime(server, "v1");
    await cache.refreshIfStale("page-open");
    const release = server.hold(first.urls.drawer);
    const failure = expect(
      cache.ensureStageReady("drawer", "v1"),
    ).rejects.toThrow("Mobile sidebar runtime changed during drawer download");
    publishRuntime(server, "v2");
    await cache.refreshIfStale("page-open");
    release();
    await failure;
  });
});
