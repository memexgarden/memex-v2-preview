import { describe, expect, it } from "vitest";
import {
  MANIFEST_URL,
  MemoryDisk,
  openCache,
  ORIGIN,
  publishRuntime,
  RuntimeServer,
} from "./test-fixtures/content-script-cache-harness";

const MINUTE = 60 * 1000;

describe("MobileContentScriptBackgroundLogic runtime refresh", () => {
  it("downloads the core stage, reports it ready and keeps it for the next start", async () => {
    const { cache, server, disk, readyVersions, errors } = openCache();
    const runtime = publishRuntime(server, "v1");

    expect(await cache.getReadyRuntime()).toBeNull();
    await cache.refreshIfStale("app-load");

    expect(await cache.getReadyRuntime()).toEqual({
      source: runtime.core,
      version: "v1",
    });
    expect(readyVersions).toEqual(["v1"]);
    // The drawer waits until a page asks for it.
    expect(server.requests).toEqual([MANIFEST_URL, runtime.urls.core]);
    // The metadata holds no script source.
    expect([...disk.items.values()].join("")).not.toContain(runtime.core);
    expect(errors).toEqual([]);

    const restarted = openCache({ disk });
    expect(await restarted.cache.getReadyRuntimeVersion()).toBe("v1");
    expect(await restarted.cache.getReadySource()).toBe(runtime.core);
    expect(restarted.server.requests).toEqual([]);
  });

  it("checks the manifest again only when the last check is 15 minutes old", async () => {
    const { cache, server, clock } = openCache();
    const runtime = publishRuntime(server, "v1");
    await cache.refreshIfStale("app-load");

    clock.now += 15 * MINUTE - 1;
    await cache.refreshIfStale("app-active");
    await cache.refreshIfStale("page-open");
    expect(server.requestsFor(MANIFEST_URL)).toBe(1);

    clock.now += 1;
    await cache.refreshIfStale("app-active");
    expect(server.requestsFor(MANIFEST_URL)).toBe(2);
    await cache.refreshIfStale("page-open");
    expect(server.requestsFor(MANIFEST_URL)).toBe(2);
    await cache.refreshIfStale("manual");
    expect(server.requestsFor(MANIFEST_URL)).toBe(3);
    // The same version is not downloaded again.
    expect(server.requestsFor(runtime.urls.core)).toBe(1);
  });

  it("shares one refresh between callers that ask at the same time", async () => {
    const { cache, server } = openCache();
    publishRuntime(server, "v1");
    await cache.initialize();
    const release = server.hold(MANIFEST_URL);

    const refreshes = Promise.all([
      cache.refreshIfStale("manual"),
      cache.refreshIfStale("page-open"),
    ]);
    release();
    await refreshes;

    expect(server.requestsFor(MANIFEST_URL)).toBe(1);
  });

  it("keeps the previous version after an update and deletes the one before it", async () => {
    const { cache, server, disk, readyVersions } = openCache();
    const first = publishRuntime(server, "v1");
    await cache.refreshIfStale("manual");
    await cache.ensureStageReady("drawer", "v1");
    const second = publishRuntime(server, "v2");
    await cache.refreshIfStale("manual");

    expect(await cache.getReadySource()).toBe(second.core);
    // An open page still runs v1 and gets its own drawer.
    expect(await cache.getReadyStageSource("drawer", "v1")).toBe(
      [first.chunks["assets/entry.js"], first.drawer].join("\n"),
    );

    publishRuntime(server, "v3");
    await cache.refreshIfStale("manual");
    expect(readyVersions).toEqual(["v1", "v2", "v3"]);
    expect([...disk.files.values()].join("\n")).not.toContain('"v1"');
    expect([...disk.files.values()]).toContain(second.core);
    await expect(cache.ensureStageReady("drawer", "v1")).rejects.toThrow(
      "Mobile sidebar runtime has no drawer stage",
    );
  });

  it("stops telling a listener that unsubscribed", async () => {
    const { cache, server, readyVersions, unsubscribe } = openCache();
    publishRuntime(server, "v1");
    await cache.refreshIfStale("manual");
    unsubscribe();
    publishRuntime(server, "v2");
    await cache.refreshIfStale("manual");
    expect(readyVersions).toEqual(["v1"]);
  });

  it("falls back to the previous version when the current file is gone, then downloads it again", async () => {
    const { cache, server, disk } = openCache();
    const first = publishRuntime(server, "v1");
    await cache.refreshIfStale("manual");
    const second = publishRuntime(server, "v2");
    await cache.refreshIfStale("manual");
    disk.evict(second.core);

    expect(await cache.getReadyRuntime()).toEqual({
      source: first.core,
      version: "v1",
    });
    await cache.refreshIfStale("manual");
    expect(await cache.getReadyRuntime()).toEqual({
      source: second.core,
      version: "v2",
    });
    expect(server.requestsFor(second.urls.core)).toBe(2);
  });

  it("downloads the core stage on demand when nothing is ready", async () => {
    const { cache, server } = openCache();
    const runtime = publishRuntime(server, "v1");
    await cache.ensureStageReady("core");
    expect(await cache.getReadyStageSource("core")).toBe(runtime.core);
    await cache.ensureStageReady("core");
    expect(server.requestsFor(MANIFEST_URL)).toBe(1);
  });

  it("reports a failed metadata write and still refreshes later", async () => {
    const { cache, server, disk, errors } = openCache();
    const runtime = publishRuntime(server, "v1");
    disk.metadataWriteError = new Error("Disk full");
    await cache.refreshIfStale("manual");
    expect(errors).toEqual([
      "mobile-sidebar-runtime-cache:refresh-if-stale:manual: Disk full",
    ]);
    disk.metadataWriteError = null;
    await cache.refreshIfStale("manual");
    expect(await cache.getReadySource()).toBe(runtime.core);
  });
});

describe("MobileContentScriptBackgroundLogic manifest checks", () => {
  const refusals: {
    name: string;
    message: string;
    overrides?: Record<string, unknown>;
    coreSha256?: string;
  }[] = [
    {
      name: "a disabled bundle",
      overrides: { enabled: false },
      message: "Mobile sidebar bundle is disabled",
    },
    {
      name: "another protocol version",
      overrides: { protocolVersion: 2 },
      message: "Mobile sidebar protocol version is incompatible",
    },
    {
      name: "a bundle for a newer app",
      overrides: { minAppVersion: "2.10.0" },
      message: "Mobile sidebar bundle requires a newer app",
    },
    {
      name: "a manifest without a version",
      overrides: { version: " " },
      message: "Mobile sidebar manifest is invalid",
    },
    {
      name: "a script of another origin",
      overrides: { scriptUrl: "https://other.test/core.js" },
      message: "Mobile sidebar script URL must match manifest origin",
    },
    {
      name: "a script that does not match its hash",
      coreSha256: "0".repeat(64),
      message: "Mobile sidebar script hash did not match manifest",
    },
  ];

  it.each(refusals)(
    "keeps the running version on $name",
    async ({ message, overrides, coreSha256 }) => {
      const { cache, server, errors, readyVersions } = openCache();
      const runtime = publishRuntime(server, "v1");
      await cache.refreshIfStale("manual");
      publishRuntime(server, "v2", { overrides, coreSha256 });
      await cache.refreshIfStale("manual");

      expect(errors).toEqual([
        `mobile-sidebar-runtime-cache:refresh-if-stale:manual: ${message}`,
      ]);
      expect(await cache.getReadySource()).toBe(runtime.core);
      expect(readyVersions).toEqual(["v1"]);
    },
  );

  it("refuses a chunk script of another origin", async () => {
    const { cache, server, errors } = openCache();
    const { manifest } = publishRuntime(server, "v1");
    manifest.stages!.drawer.chunks["assets/notes.js"].scriptUrl =
      "https://other.test/notes.js";
    server.serve(MANIFEST_URL, JSON.stringify(manifest));
    await cache.refreshIfStale("manual");
    expect(errors).toEqual([
      "mobile-sidebar-runtime-cache:refresh-if-stale:manual: Mobile sidebar script URL must match manifest origin",
    ]);
    expect(await cache.getReadySource()).toBeNull();
  });

  it("accepts a bundle whose minimum app version is this app", async () => {
    const { cache, server } = openCache({ appVersion: "2.10.0" });
    publishRuntime(server, "v1", { overrides: { minAppVersion: "2.9.5" } });
    await cache.refreshIfStale("manual");
    expect(await cache.getReadyRuntimeVersion()).toBe("v1");
  });

  it("does not use a cached version that needs a newer app", async () => {
    const { cache, server, disk } = openCache({ appVersion: "3.0.0" });
    publishRuntime(server, "v1", { overrides: { minAppVersion: "3.0.0" } });
    await cache.refreshIfStale("manual");
    const downgraded = openCache({ disk, appVersion: "2.9.9" });
    expect(await downgraded.cache.getReadySource()).toBeNull();
    expect(await downgraded.cache.getReadyRuntimeVersion()).toBeNull();
  });

  it("asks only over HTTPS in production", async () => {
    const { cache, server, errors } = openCache({
      manifestUrl: "http://memex.test/sidebar-runtime/manifest.json",
    });
    await cache.refreshIfStale("manual");
    expect(server.requests).toEqual([]);
    expect(errors).toEqual([
      "mobile-sidebar-runtime-cache:refresh-if-stale:manual: Mobile sidebar manifest URL must use HTTPS",
    ]);
  });

  it("runs a single-script runtime, which has no drawer", async () => {
    const { cache, server } = openCache();
    const scriptUrl = `${ORIGIN}/runtime.js`;
    server.serve(scriptUrl, "single()");
    server.serve(
      MANIFEST_URL,
      JSON.stringify({
        enabled: true,
        protocolVersion: 3,
        version: "single-1",
        scriptUrl,
      }),
    );
    await cache.refreshIfStale("manual");
    expect(await cache.getReadySource()).toBe("single()");
    expect(await cache.getReadyStageSource("drawer")).toBeNull();
    await expect(cache.ensureStageReady("drawer")).rejects.toThrow(
      "Mobile sidebar runtime has no drawer stage",
    );
  });
});

describe("MobileContentScriptBackgroundLogic in development", () => {
  const directManifestUrl = `${ORIGIN}/save-url-runtime/manifest.json`;
  const directScriptUrl = `${ORIGIN}/save-url-runtime.js`;

  it("runs the direct script when the manifest is missing, from memory only", async () => {
    const { cache, server, disk, errors, readyVersions } = openCache({
      isProduction: false,
      manifestUrl: directManifestUrl,
    });
    server.serve(directScriptUrl, "direct()");
    await cache.refreshIfStale("manual");

    expect(await cache.getReadyRuntime()).toEqual({
      source: "direct()",
      version: `direct:${directScriptUrl}`,
    });
    expect(readyVersions).toEqual([`direct:${directScriptUrl}`]);
    expect(errors[0]).toBe(
      "mobile-sidebar-runtime-cache:manifest-refresh:dev-fallback: Mobile sidebar manifest fetch failed: 404",
    );
    expect(disk.items.size).toBe(0);
    expect(disk.files.size).toBe(0);
  });

  it("reports a direct script that is empty", async () => {
    const { cache, server, errors } = openCache({
      isProduction: false,
      manifestUrl: directManifestUrl,
    });
    server.serve(directScriptUrl, "  ");
    await cache.refreshIfStale("manual");
    expect(errors[1]).toBe(
      "mobile-sidebar-runtime-cache:refresh-if-stale:manual: Mobile sidebar direct script was empty",
    );
    expect(await cache.getReadySource()).toBeNull();
  });

  it("does not read the disk cache of a production build", async () => {
    const server = new RuntimeServer();
    const disk = new MemoryDisk();
    publishRuntime(server, "v1");
    await openCache({ server, disk }).cache.refreshIfStale("manual");
    const development = openCache({ disk, isProduction: false });
    expect(await development.cache.getReadySource()).toBeNull();
  });
});
