import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, it, onTestFinished } from "vitest";
import { MemoryLoggerService } from "@app/common/features/core/services/memory-logger-service";
import { getFaviconAssetPathForHost } from "@app/common/features/core/utils/content/favicon-asset-path";
import { FaviconDiscoveryService } from "@app/common/features/favicons/services/favicon-discovery-service";
import { FaviconStorage } from "@app/common/features/favicons/storage/favicon-storage";
import { ObjectStorageService } from "@app/common/features/object-storage/services/object-storage-service";
import { runFunctionHandler } from "../../core/handlers/handler-effect";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { createTestBackend } from "../../core/tests/api";
import { RequestCancelledError } from "../../core/utils/boundary-effect";
import { FaviconFetcherLogic } from "../logic/favicon-fetcher-logic";
import { fetchFavicon, fetchFaviconOptions } from "./index";

const icon = readFileSync(
  new URL(
    "../../tiktok/testing/post-detail-7603570874620382478.avatar-medium.jpg",
    import.meta.url,
  ),
);

/** A local server answers for the site, and the test stack stores the icon. */
async function startSite(options: {
  hold?: boolean;
  beforeUpload?: () => Promise<void>;
  port?: string;
  refuseUpload?: boolean;
}) {
  const requested = Promise.withResolvers<void>();
  let open = 0;
  const allClosed = Promise.withResolvers<void>();
  const server = createServer((request, response) => {
    open += 1;
    response.on("close", () => {
      open -= 1;
      if (open === 0) allClosed.resolve();
    });
    requested.resolve();
    if (options.hold) return;
    if (request.url === "/") {
      response.writeHead(200, { "content-type": "text/html" });
      response.end('<link rel="icon" href="/logo.jpg">');
      return;
    }
    response.writeHead(request.url === "/logo.jpg" ? 200 : 404, {
      "content-type": "image/jpeg",
    });
    response.end(request.url === "/logo.jpg" ? icon : undefined);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const backend = await createTestBackend();
  const objects = new ObjectStorageService({
    publicOrigin: backend.stack.baseUrl,
    serviceKey: backend.stack.serviceRoleKey,
    fetch,
  });
  const strangerObjects = new ObjectStorageService({
    publicOrigin: backend.stack.baseUrl,
    serviceKey: "not-the-service-key",
    fetch,
  });
  // The test stack keeps its objects, so each site has its own name.
  const host = `news-${randomUUID()}.example.com`;
  const asset = { bucket: "images", path: getFaviconAssetPathForHost(host)! };
  onTestFinished(async () => {
    server.close();
    server.closeAllConnections();
    await objects.remove({ bucket: asset.bucket, paths: [asset.path] });
    await backend.close();
  });
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const logger = new MemoryLoggerService();
  const logic = new FaviconFetcherLogic({
    storage: new FaviconStorage({
      uploadObject: async (upload) => {
        await options.beforeUpload?.();
        return (options.refuseUpload ? strangerObjects : objects).upload(
          upload,
        );
      },
    }),
    logger,
    discovery: new FaviconDiscoveryService({
      fetchFn: (url, init) => fetch(origin + new URL(url).pathname, init),
    }),
  });
  const controller = new AbortController();
  const result = runFunctionHandler({
    handler: fetchFavicon,
    input: { domain: host + (options.port ?? "") },
    deps: {
      request: new Request("https://memex.test/fetch-favicon", {
        method: "POST",
        signal: controller.signal,
      }),
      faviconWorkflow: { createLogic: async () => logic },
    } as unknown as FunctionHandlerDeps,
    options: fetchFaviconOptions,
  });
  return {
    result,
    controller,
    requested,
    allClosed,
    logger,
    storedIcon: () => objects.download(asset),
  };
}

it("closes the discovery requests when the caller leaves", async () => {
  const site = await startSite({ hold: true });
  await site.requested.promise;
  site.controller.abort();

  await expect(site.result).rejects.toBeInstanceOf(RequestCancelledError);
  await site.allClosed.promise;
  expect((await site.storedIcon()).error).toMatchObject({ status: 404 });
  expect(site.logger.entries).toEqual([]);
});

it("finishes a started save when the caller leaves", async () => {
  const started = Promise.withResolvers<void>();
  const left = Promise.withResolvers<void>();
  const site = await startSite({
    beforeUpload: () => {
      started.resolve();
      return left.promise;
    },
  });
  await started.promise;
  site.controller.abort();
  left.resolve();

  await expect(site.result).rejects.toBeInstanceOf(RequestCancelledError);
  const { data, error } = await site.storedIcon();
  expect(error).toBeNull();
  expect(Buffer.from(await data!.arrayBuffer()).equals(icon)).toBe(true);
});

it("reports an icon that the object storage refused", async () => {
  const site = await startSite({ refuseUpload: true });
  await expect(site.result).resolves.toEqual({
    domain: "example.com",
    status: "error",
  });
  expect(site.logger.entries).toMatchObject([
    { level: "warn", message: "Error fetching favicon" },
  ]);
  expect((await site.storedIcon()).error).toMatchObject({ status: 404 });
});

it("reports a refused save as an error status and not as a crash", async () => {
  // Storage refuses a host with an impossible port.
  const site = await startSite({ port: ":99999" });
  await expect(site.result).resolves.toEqual({
    domain: "example.com",
    status: "error",
  });
  expect(site.logger.entries).toMatchObject([
    { level: "warn", message: "Error fetching favicon" },
  ]);
});
