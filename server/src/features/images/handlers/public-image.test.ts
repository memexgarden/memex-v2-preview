import { once } from "node:events";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { createClient } from "@supabase/supabase-js";
import { Effect } from "effect";
import { expect, it, onTestFinished, vi } from "vitest";
import { ObjectStorageService } from "@app/common/features/object-storage/services/object-storage-service";
import { ObjectStorageError } from "@app/common/features/object-storage/types";
import type { BackendDatabase } from "../../core/database/database";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { createPublicImageRequestLogic } from "../../core/live/request-logic-factories";
import { RequestCancelledError } from "../../core/utils/boundary-effect";
import { BackendSentryService } from "../../error-handling/services/backend-sentry-service";
import { ImagesStorage } from "../storage/images-storage";
import { publicImage } from "./public-image";

const image = readFileSync(
  new URL(
    "../../tiktok/testing/post-detail-7603570874620382478.avatar-medium.jpg",
    import.meta.url,
  ),
);
const storagePath = "images/avatars/" + crypto.randomUUID();

async function setup(
  options: {
    error?: "noSuchKey" | "accessDenied";
    holdBody?: boolean;
    ignoreAbort?: boolean;
  } = {},
) {
  const { errors } = await import(
    new URL(
      "../../../../services/railway/storage-gateway/errors.mjs",
      import.meta.url,
    ).href
  );
  const failure = options.error && errors[options.error]();
  const closed = Promise.withResolvers<void>();
  const headers = Promise.withResolvers<Response>();
  const release = Promise.withResolvers<void>();
  const uploaded = Promise.withResolvers<Buffer>();
  const server = createServer(async (request, response) => {
    if (request.method === "POST") {
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(chunk);
      uploaded.resolve(Buffer.concat(chunks));
      await release.promise;
      response.end();
      return;
    }
    response.on("close", () => closed.resolve());
    response.writeHead(failure ? failure.httpStatus : 200, {
      "content-type": failure ? "application/json" : "image/jpeg",
    });
    const body = failure ? Buffer.from(JSON.stringify(failure.body)) : image;
    response.write(body.subarray(0, 1));
    if (options.holdBody) await release.promise;
    response.end(body.subarray(1));
  });
  server.listen(0, "127.0.0.1");
  onTestFinished(() => {
    release.resolve();
    server.close();
    server.closeAllConnections();
  });
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("No HTTP port");
  const origin = `http://127.0.0.1:${address.port}`;
  const controller = new AbortController();
  const serviceKey = crypto.randomUUID();
  const requests: Request[] = [];
  const objectStorage = new ObjectStorageService({
    publicOrigin: origin,
    serviceKey,
    fetch: async (input, init) => {
      const request = new Request(input, init);
      requests.push(request);
      const response = await fetch(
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
    db: createClient<BackendDatabase>(origin, serviceKey),
  });
  const backendSentry: FunctionHandlerDeps["services"]["backendSentry"] =
    new BackendSentryService({
      dsn: "",
      getEnvironment: () => "test",
      isEnabled: () => false,
    });
  const capture = vi.spyOn(backendSentry, "captureException");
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
    capture,
    closed,
    headers,
    release,
    images,
    uploaded,
    failure,
  };
}

it("serves stored bytes and keeps the cache policy for a public image", async () => {
  const { read, capture } = await setup();
  const response = await read();
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toContain("immutable");
  expect(Buffer.from(await response.arrayBuffer())).toEqual(image);
  expect(capture).not.toHaveBeenCalled();
});

it("distinguishes a missing image from a gateway failure and reports the storage error once", async () => {
  const missing = await setup({ error: "noSuchKey" });
  expect((await missing.read()).status).toBe(404);
  expect(missing.capture).not.toHaveBeenCalled();
  const denied = await setup({ error: "accessDenied" });
  expect((await denied.read()).status).toBe(500);
  expect(denied.capture).toHaveBeenCalledTimes(1);
  const error = denied.capture.mock.calls[0]?.[0];
  expect(error).toBeInstanceOf(ObjectStorageError);
  expect(error).toMatchObject({
    status: Number(denied.failure.body.statusCode),
    code: denied.failure.body.code,
    message: denied.failure.body.message,
  });
});

it("does not request an image after disconnect", async () => {
  const world = await setup();
  world.controller.abort();
  await expect(world.read()).rejects.toBeInstanceOf(RequestCancelledError);
  expect(world.requests).toHaveLength(0);
});

it.each([undefined, "noSuchKey"] as const)(
  "stops a pending image body on disconnect (gateway error %s)",
  async (error) => {
    const world = await setup({ error, holdBody: true });
    const result = world.read();
    const response = await world.headers.promise;
    await vi.waitFor(() => expect(response.bodyUsed).toBe(true));
    world.controller.abort();
    await expect(result).rejects.toBeInstanceOf(RequestCancelledError);
    await world.closed.promise;
    expect(world.capture).not.toHaveBeenCalled();
  },
);

it("releases the viewer before a late download finishes and lets an accepted upload finish", async () => {
  const world = await setup({ ignoreAbort: true });
  const read = world.read();
  const response = await world.headers.promise;
  const upload = world.images.uploadImageAsset({
    storagePath,
    bytes: image,
    contentType: "image/jpeg",
  });
  expect(await world.uploaded.promise).toEqual(image);
  world.controller.abort();
  await expect(read).rejects.toBeInstanceOf(RequestCancelledError);
  expect(world.requests[0]?.signal.aborted).toBe(true);
  world.release.resolve();
  await upload;
  expect(response.bodyUsed).toBe(false);
  await response.body?.cancel();
  expect(world.capture).not.toHaveBeenCalled();
});

it("fails without a request when a stored image path is relative", async () => {
  const world = await setup();
  const result = await Effect.runPromise(
    world.images
      .downloadImageAssetEffect({
        storagePath: "images/../avatars",
        throwOnError: true,
      })
      .pipe(Effect.result),
  );
  expect(result).toMatchObject({
    _tag: "Failure",
    failure: { message: "Invalid storage object path" },
  });
  expect(world.requests).toHaveLength(0);
});
