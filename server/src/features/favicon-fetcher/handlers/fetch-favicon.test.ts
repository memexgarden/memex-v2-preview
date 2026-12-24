import { readFileSync } from "node:fs";
import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, it, onTestFinished, vi } from "vitest";
import { getFaviconAssetPathForHost } from "@app/common/features/core/utils/content/favicon-asset-path";
import { FaviconDiscoveryService } from "@app/common/features/favicons/services/favicon-discovery-service";
import { FaviconStorage } from "@app/common/features/favicons/storage/favicon-storage";
import { runFunctionHandler } from "../../core/handlers/handler-effect";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { RequestCancelledError } from "../../core/utils/boundary-effect";
import { FaviconFetcherLogic } from "../logic/favicon-fetcher-logic";
import { fetchFavicon, fetchFaviconOptions } from "./index";

const icon = readFileSync(
  new URL(
    "../../tiktok/testing/post-detail-7603570874620382478.avatar-medium.jpg",
    import.meta.url,
  ),
);

/** The real discovery in front of a local server that answers for the site. */
async function startSite(options: {
  hold: boolean;
  uploadObject: (upload: { path: string }) => Promise<void>;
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
  onTestFinished(() => {
    server.close();
    server.closeAllConnections();
  });
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const warn = vi.fn();
  const logic = new FaviconFetcherLogic({
    storage: new FaviconStorage({ uploadObject: options.uploadObject }),
    logger: { warn } as never,
    discovery: new FaviconDiscoveryService({
      fetchFn: (url, init) => fetch(origin + new URL(url).pathname, init),
    }),
  });
  const controller = new AbortController();
  const result = runFunctionHandler({
    handler: fetchFavicon,
    input: { domain: "news.example.com" },
    deps: {
      request: new Request("https://memex.test/fetch-favicon", {
        method: "POST",
        signal: controller.signal,
      }),
      faviconWorkflow: { createLogic: async () => logic },
    } as unknown as FunctionHandlerDeps,
    options: fetchFaviconOptions,
  });
  return { result, controller, requested, allClosed, warn };
}

it("closes the discovery requests when the caller leaves", async () => {
  const uploadObject = vi.fn(async () => undefined);
  const site = await startSite({ hold: true, uploadObject });
  await site.requested.promise;
  site.controller.abort();

  await expect(site.result).rejects.toBeInstanceOf(RequestCancelledError);
  await site.allClosed.promise;
  expect(uploadObject).not.toHaveBeenCalled();
  expect(site.warn).not.toHaveBeenCalled();
});

it("finishes a started save when the caller leaves", async () => {
  const started = Promise.withResolvers<void>();
  const stored = Promise.withResolvers<void>();
  const saved: string[] = [];
  const site = await startSite({
    hold: false,
    uploadObject: async ({ path }) => {
      started.resolve();
      await stored.promise;
      saved.push(path);
    },
  });
  await started.promise;
  site.controller.abort();
  stored.resolve();

  await expect(site.result).rejects.toBeInstanceOf(RequestCancelledError);
  expect(saved).toEqual([getFaviconAssetPathForHost("news.example.com")]);
});

it("reports a failed save as an error status and not as a crash", async () => {
  const site = await startSite({
    hold: false,
    uploadObject: () => {
      throw new Error("Storage is full");
    },
  });
  await expect(site.result).resolves.toEqual({
    domain: "example.com",
    status: "error",
  });
  expect(site.warn).toHaveBeenCalledOnce();
});
