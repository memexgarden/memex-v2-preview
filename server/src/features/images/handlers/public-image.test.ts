import { once } from "node:events";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, it, onTestFinished, vi } from "vitest";
import { createBackendObjectStorage } from "../../core/live/object-storage";
import { ObjectStorageError } from "@app/common/features/object-storage/types";
import { withMemexApiRequests } from "@app/common/features/core/utils/instance/api-client-fetch";
import { createTestBackend } from "../../core/tests/api";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { createPublicImageRequestLogic } from "../../core/live/request-logic-factories";
import { RequestCancelledError } from "../../core/utils/boundary-effect";
import { ImagesStorage } from "../storage/images-storage";
import { publicImage } from "./public-image";

const image = readFileSync(
  new URL(
    "../../tiktok/testing/post-detail-7603570874620382478.avatar-medium.jpg",
    import.meta.url,
  ),
);
/** The public image handler, with a proxy before the real storage gateway. */
async function setup(
  options: {
    missing?: boolean;
    dropConnection?: boolean;
    holdBody?: boolean;
    ignoreAbort?: boolean;
  } = {},
) {
  const backend = await createTestBackend();
  const gateway = createBackendObjectStorage({
    publicOrigin: backend.stack.baseUrl,
    serviceKey: backend.stack.serviceRoleKey,
    fetch: withMemexApiRequests(fetch, [backend.stack.baseUrl]),
  });
  const storagePath = `images/avatars/${crypto.randomUUID()}`;
  const uploadPath = `images/avatars/${crypto.randomUUID()}`;
  onTestFinished(async () => {
    await gateway.remove({
      bucket: "images",
      paths: [storagePath, uploadPath],
    });
    await backend.close();
  });
  if (!options.missing) {
    const { error } = await gateway.upload({
      bucket: "images",
      path: storagePath,
      body: image,
      contentType: "image/jpeg",
    });
    if (error) throw error;
  }

  const closed = Promise.withResolvers<void>();
  const headers = Promise.withResolvers<Response>();
  const release = Promise.withResolvers<void>();
  const uploadStarted = Promise.withResolvers<void>();
  const server = createServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk);
    const isRead = request.method === "GET";
    if (isRead && options.dropConnection) {
      request.socket.destroy();
      return;
    }
    if (!isRead) {
      uploadStarted.resolve();
      await release.promise;
    }
    const requestHeaders = new Headers(
      request.headers as Record<string, string>,
    );
    for (const name of ["host", "connection", "content-length"])
      requestHeaders.delete(name);
    const upstream = await fetch(new URL(request.url!, backend.stack.baseUrl), {
      method: request.method,
      headers: requestHeaders,
      body: chunks.length ? Buffer.concat(chunks) : undefined,
    });
    const body = Buffer.from(await upstream.arrayBuffer());
    response.on("close", () => closed.resolve());
    response.writeHead(upstream.status, {
      "content-type": upstream.headers.get("content-type") ?? "",
    });
    response.write(body.subarray(0, 1));
    if (isRead && options.holdBody) await release.promise;
    response.end(body.subarray(1));
  });
  server.listen(0, "127.0.0.1");
  onTestFinished(() => {
    release.resolve();
    server.close();
    server.closeAllConnections();
  });
  await once(server, "listening");
  const { port } = server.address() as AddressInfo;
  const origin = `http://127.0.0.1:${port}`;
  const proxyFetch = withMemexApiRequests(fetch, [origin]);
  const controller = new AbortController();
  const requests: Request[] = [];
  const objectStorage = createBackendObjectStorage({
    publicOrigin: origin,
    serviceKey: backend.stack.serviceRoleKey,
    fetch: async (input, init) => {
      const request = new Request(input, init);
      requests.push(request);
      const response = await proxyFetch(
        request,
        options.ignoreAbort ? { signal: null } : {},
      );
      if (request.method === "GET") {
        headers.resolve(response);
        if (options.ignoreAbort) await release.promise;
      }
      return response;
    },
  });
  const images: FunctionHandlerDeps["storage"]["images"] = new ImagesStorage({
    objectStorage,
    db: backend.serviceClient,
  });
  const captured: unknown[] = [];
  const backendSentry = {
    captureException: (error: unknown) => captured.push(error),
  } as unknown as FunctionHandlerDeps["services"]["backendSentry"];
  const deps = {
    request: new Request(`${origin}/public-image/${storagePath}`, {
      signal: controller.signal,
    }),
    publicImageWorkflow: createPublicImageRequestLogic(),
    storage: { images },
    services: { backendSentry },
  } as FunctionHandlerDeps;
  return {
    read: () => publicImage(null, deps),
    controller,
    requests,
    captured,
    closed,
    headers,
    release,
    images,
    uploadStarted,
    gateway,
    uploadPath,
  };
}

it("serves stored bytes and keeps the cache policy for a public image", async () => {
  const { read, captured } = await setup();
  const response = await read();
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toContain("immutable");
  expect(Buffer.from(await response.arrayBuffer())).toEqual(image);
  expect(captured).toEqual([]);
});

it("distinguishes a missing image from a gateway failure and reports the storage error once", async () => {
  const missing = await setup({ missing: true });
  expect((await missing.read()).status).toBe(404);
  expect(missing.captured).toEqual([]);
  const dropped = await setup({ dropConnection: true });
  expect((await dropped.read()).status).toBe(500);
  expect(dropped.captured).toHaveLength(1);
  expect(dropped.captured[0]).toBeInstanceOf(ObjectStorageError);
  expect(dropped.captured[0]).toMatchObject({ code: "NetworkError" });
});

it("does not request an image after disconnect", async () => {
  const world = await setup();
  world.controller.abort();
  await expect(world.read()).rejects.toBeInstanceOf(RequestCancelledError);
  expect(world.requests).toHaveLength(0);
});

it.each([false, true])(
  "stops a pending image body on disconnect (missing image: %s)",
  async (missing) => {
    const world = await setup({ missing, holdBody: true });
    const result = world.read();
    const response = await world.headers.promise;
    await vi.waitFor(() => expect(response.bodyUsed).toBe(true));
    world.controller.abort();
    await expect(result).rejects.toBeInstanceOf(RequestCancelledError);
    await world.closed.promise;
    expect(world.captured).toEqual([]);
  },
);

it("releases the viewer before a late download finishes and lets an accepted upload finish", async () => {
  const world = await setup({ ignoreAbort: true });
  const read = world.read();
  const response = await world.headers.promise;
  const upload = world.images.uploadImageAsset({
    storagePath: world.uploadPath,
    bytes: image,
    contentType: "image/jpeg",
  });
  await world.uploadStarted.promise;
  world.controller.abort();
  await expect(read).rejects.toBeInstanceOf(RequestCancelledError);
  expect(world.requests[0]?.signal.aborted).toBe(true);
  world.release.resolve();
  await upload;
  const stored = await world.gateway.download({
    bucket: "images",
    path: world.uploadPath,
  });
  expect(Buffer.from(await stored.data!.arrayBuffer())).toEqual(image);
  expect(response.bodyUsed).toBe(false);
  await response.body?.cancel();
  expect(world.captured).toEqual([]);
});
