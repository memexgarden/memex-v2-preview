import { once } from "node:events";
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import { Effect, Fiber } from "effect";
import { expect, it, onTestFinished } from "vitest";
import { ObjectStorageError } from "@app/common/features/object-storage/types";
import {
  MEMEX_PUBLIC_ENDPOINT_PATHS,
  STORAGE_PUBLIC_IMAGE_RENDER_PATH,
} from "@app/common/features/self-hosting/types";
import { openObjectStorage } from "./object-storage";

const STORAGE_PREFIX = MEMEX_PUBLIC_ENDPOINT_PATHS.storage;

async function startServer(
  handler: (request: IncomingMessage, response: ServerResponse) => void,
) {
  const server = createServer(handler);
  server.listen(0, "127.0.0.1");
  onTestFinished(() => {
    server.close();
    server.closeAllConnections();
  });
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("No HTTP port");
  return `http://127.0.0.1:${address.port}`;
}

/** Sends the first bytes of each answer and holds the rest open. */
async function setup(status = 200) {
  const answered = Promise.withResolvers<AbortSignal | null | undefined>();
  const closed = Promise.withResolvers<void>();
  let requests = 0;
  const publicOrigin = await startServer((_request, response) => {
    requests += 1;
    response.on("close", () => closed.resolve());
    response.writeHead(status, { "content-type": "application/json" });
    response.write("{");
  });
  const access = openObjectStorage({
    fetch: async (input, init) => {
      const response = await fetch(input, init);
      answered.resolve(init?.signal);
      return response;
    },
    publicOrigin,
    serviceKey: "key",
  });
  return {
    storage: access.objectStorage,
    openObjectReads: access.openObjectReads,
    answered,
    closed,
    countRequests: () => requests,
  };
}

const object = { bucket: "images", path: "avatars/one" };

it.each(["download", "signed URL"] as const)(
  "closes the connection of an interrupted %s read",
  async (read) => {
    const { storage, answered, closed } = await setup();
    const fiber = Effect.runFork<unknown, unknown>(
      read === "download"
        ? storage.downloadEffect(object)
        : storage.createSignedUrlEffect({ ...object, expiresIn: 60 }),
    );
    const signal = await answered.promise;
    // The client now reads the body, which the server holds open.
    await new Promise((resolve) => setImmediate(resolve));
    await Effect.runPromise(Fiber.interrupt(fiber));
    expect(signal?.aborted).toBe(true);
    await closed.promise;
  },
);

it("closes the connection when an error response body read is interrupted", async () => {
  const { storage, answered, closed } = await setup(500);
  const fiber = Effect.runFork<unknown, unknown>(
    storage.downloadEffect(object),
  );
  const signal = await answered.promise;
  await new Promise((resolve) => setImmediate(resolve));
  await Effect.runPromise(Fiber.interrupt(fiber));
  expect(signal?.aborted).toBe(true);
  await closed.promise;
});

it("cancels a held body read when the openObjectReads signal aborts", async () => {
  const { openObjectReads, answered, closed } = await setup();
  const controller = new AbortController();
  const readPromise = openObjectReads(controller.signal).download(object);
  await answered.promise;
  await new Promise((resolve) => setImmediate(resolve));
  controller.abort();
  await expect(readPromise).rejects.toThrow();
  await closed.promise;
});

it("returns normal results across storage operations", async () => {
  const requests: Array<{
    method: string | undefined;
    url: string | undefined;
    contentType: string | undefined;
    upsert: string | undefined;
  }> = [];
  const publicOrigin = await startServer((request, response) => {
    requests.push({
      method: request.method,
      url: request.url,
      contentType: request.headers["content-type"],
      upsert: request.headers["x-upsert"] as string | undefined,
    });
    if (request.url === `${STORAGE_PREFIX}/object/images/avatars/one`) {
      if (request.method === "POST") {
        response.writeHead(200, { "content-type": "application/json" });
        response.end(JSON.stringify({ Key: "images/avatars/one" }));
        return;
      }
      response.writeHead(200, { "content-type": "text/plain" });
      response.end("avatar-bytes");
      return;
    }
    if (
      request.url ===
      `${STORAGE_PREFIX}/render/image/authenticated/images/avatars/one?width=200&quality=80`
    ) {
      response.writeHead(200, { "content-type": "image/webp" });
      response.end("thumb-bytes");
      return;
    }
    if (request.url === `${STORAGE_PREFIX}/object/sign/images/avatars/one`) {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ signedURL: "/object/sign/token-1" }));
      return;
    }
    if (
      request.url === `${STORAGE_PREFIX}/object/upload/sign/images/avatars/one`
    ) {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(
        JSON.stringify({
          url: "/object/upload/sign/token-2",
          token: "upload-token",
        }),
      );
      return;
    }
    if (request.url === `${STORAGE_PREFIX}/object/move`) {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ message: "Successfully moved" }));
      return;
    }
    if (
      request.url === `${STORAGE_PREFIX}/object/images` &&
      request.method === "DELETE"
    ) {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify([{ name: "avatars/one" }]));
      return;
    }
    if (request.url === `${STORAGE_PREFIX}/bucket`) {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(
        JSON.stringify([{ id: "images", name: "images", public: false }]),
      );
      return;
    }
    response.writeHead(404);
    response.end("not found");
  });

  const { objectStorage: storage } = openObjectStorage({
    fetch,
    publicOrigin,
    serviceKey: "key",
  });

  const uploaded = await storage.upload({
    bucket: "images",
    path: "/avatars//one/",
    body: "avatar-bytes",
    contentType: "text/plain",
    upsert: true,
  });
  expect(uploaded).toEqual({ data: { path: "avatars/one" }, error: null });

  const downloaded = await storage.download(object);
  expect(downloaded.error).toBeNull();
  expect(await downloaded.data?.text()).toBe("avatar-bytes");

  const transformed = await Effect.runPromise(
    storage.downloadEffect({
      ...object,
      transform: { width: 200, quality: 80 },
    }),
  );
  expect(transformed.error).toBeNull();
  expect(await transformed.data?.text()).toBe("thumb-bytes");

  const signed = await Effect.runPromise(
    storage.createSignedUrlEffect({ ...object, expiresIn: 60 }),
  );
  expect(signed).toEqual({
    data: { signedUrl: `${publicOrigin}${STORAGE_PREFIX}/object/sign/token-1` },
    error: null,
  });

  const signedUpload = await storage.createSignedUploadUrl({
    ...object,
    upsert: true,
  });
  expect(signedUpload).toEqual({
    data: {
      signedUrl: `${publicOrigin}${STORAGE_PREFIX}/object/upload/sign/token-2`,
      token: "upload-token",
      path: "avatars/one",
    },
    error: null,
  });

  const moved = await storage.move({
    bucket: "images",
    fromPath: "/avatars/one",
    toPath: "/avatars/two",
  });
  expect(moved).toEqual({
    data: { message: "Successfully moved" },
    error: null,
  });

  const removed = await storage.remove({
    bucket: "images",
    paths: ["avatars/one"],
  });
  expect(removed).toEqual({ data: [{ name: "avatars/one" }], error: null });

  const buckets = await storage.listBuckets();
  expect(buckets).toEqual({
    data: [{ id: "images", name: "images", public: false }],
    error: null,
  });

  expect(
    storage.getPublicUrl({
      ...object,
      transform: { width: 120, format: "origin" },
    }),
  ).toBe(
    `${publicOrigin}${STORAGE_PUBLIC_IMAGE_RENDER_PATH}/images/avatars/one?width=120&format=origin`,
  );
  expect(requests[0]).toMatchObject({
    method: "POST",
    url: `${STORAGE_PREFIX}/object/images/avatars/one`,
    contentType: "text/plain",
    upsert: "true",
  });
});

it("returns structured ObjectStorageError for HTTP and network failures", async () => {
  const publicOrigin = await startServer((request, response) => {
    if (request.url?.endsWith("/missing")) {
      response.writeHead(404, { "content-type": "application/json" });
      response.end(
        JSON.stringify({
          message: "Object not found",
          statusCode: "404",
          code: "NoSuchKey",
        }),
      );
      return;
    }
    response.writeHead(502, { "content-type": "text/plain" });
    response.end("Bad gateway");
  });

  const { objectStorage: storage } = openObjectStorage({
    fetch,
    publicOrigin,
    serviceKey: "key",
  });

  const jsonError = await storage.download({
    bucket: "images",
    path: "avatars/missing",
  });
  expect(jsonError.data).toBeNull();
  expect(jsonError.error).toBeInstanceOf(ObjectStorageError);
  expect(jsonError.error).toMatchObject({
    message: "Object not found",
    status: 404,
    code: "NoSuchKey",
  });

  const textError = await storage.download({
    bucket: "images",
    path: "avatars/other",
  });
  expect(textError.data).toBeNull();
  expect(textError.error).toBeInstanceOf(ObjectStorageError);
  expect(textError.error).toMatchObject({
    message: "Bad gateway",
    status: 502,
    code: undefined,
  });

  const { objectStorage: offlineStorage } = openObjectStorage({
    fetch: async () => {
      throw new TypeError("fetch failed");
    },
    publicOrigin,
    serviceKey: "key",
  });
  const networkError = await offlineStorage.download(object);
  expect(networkError.data).toBeNull();
  expect(networkError.error).toBeInstanceOf(ObjectStorageError);
  expect(networkError.error).toMatchObject({
    message: "fetch failed",
    status: 0,
    code: "NetworkError",
  });
});

it("keeps an accepted upload running when a caller read signal aborts", async () => {
  const releaseUpload = Promise.withResolvers<void>();
  const uploadStarted = Promise.withResolvers<void>();
  const readAnswered = Promise.withResolvers<void>();
  const readClosed = Promise.withResolvers<void>();
  const publicOrigin = await startServer((request, response) => {
    if (request.method === "POST") {
      uploadStarted.resolve();
      void releaseUpload.promise.then(() => {
        response.writeHead(200, { "content-type": "application/json" });
        response.end(JSON.stringify({ Key: "images/avatars/one" }));
      });
      return;
    }
    response.on("close", () => readClosed.resolve());
    response.writeHead(200, { "content-type": "application/json" });
    response.write("{");
  });

  const { objectStorage, openObjectReads } = openObjectStorage({
    fetch: async (input, init) => {
      const response = await fetch(input, init);
      if ((init?.method ?? "GET") === "GET") {
        readAnswered.resolve();
      }
      return response;
    },
    publicOrigin,
    serviceKey: "key",
  });

  const readController = new AbortController();
  const readPromise = openObjectReads(readController.signal).download(object);
  const uploadPromise = objectStorage.upload({
    ...object,
    body: "persisted",
    contentType: "text/plain",
  });

  await Promise.all([uploadStarted.promise, readAnswered.promise]);
  await new Promise((resolve) => setImmediate(resolve));
  readController.abort();
  await expect(readPromise).rejects.toThrow();
  await readClosed.promise;

  releaseUpload.resolve();
  await expect(uploadPromise).resolves.toEqual({
    data: { path: "avatars/one" },
    error: null,
  });
});

it("returns a failure without a request for a relative object path", async () => {
  const { storage, countRequests } = await setup();
  const relative = { bucket: "images", path: "avatars/../secret" };
  const results = await Effect.runPromise(
    Effect.all([
      Effect.result(storage.downloadEffect(relative)),
      Effect.result(
        storage.createSignedUrlEffect({ ...relative, expiresIn: 60 }),
      ),
    ]),
  );
  for (const result of results) {
    expect(result).toMatchObject({
      _tag: "Failure",
      failure: { message: "Invalid storage object path" },
    });
  }
  await expect(
    storage.upload({ ...relative, body: "x", contentType: "text/plain" }),
  ).rejects.toThrow("Invalid storage object path");
  await expect(storage.createSignedUploadUrl(relative)).rejects.toThrow(
    "Invalid storage object path",
  );
  expect(countRequests()).toBe(0);
});
