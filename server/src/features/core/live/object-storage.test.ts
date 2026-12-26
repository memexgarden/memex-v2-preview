import { once } from "node:events";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { Effect, Fiber } from "effect";
import { expect, it, onTestFinished } from "vitest";
import { CONTENT_BODIES_STORAGE_BUCKET } from "@app/common/features/content-bodies/types";
import { withMemexApiRequests } from "@app/common/features/core/utils/instance/api-client-fetch";
import { ObjectStorageError } from "@app/common/features/object-storage/types";
import {
  MEMEX_PUBLIC_ENDPOINT_PATHS,
  STORAGE_PUBLIC_IMAGE_RENDER_PATH,
} from "@app/common/features/self-hosting/types";
import { createTestBackend } from "../tests/api";
import { openObjectStorage } from "./object-storage";

const STORAGE_PREFIX = MEMEX_PUBLIC_ENDPOINT_PATHS.storage;
const pdfBytes = readFileSync(
  new URL(
    "../../page-interactions/testing/pdf-fixtures/2406.00693v2/source.pdf",
    import.meta.url,
  ),
);
const htmlBytes = readFileSync(
  new URL(
    "../../linkedIn/testing/linkedin-7475148172114284544-no-quote.html",
    import.meta.url,
  ),
);
const imageBytes = readFileSync(
  new URL(
    "../../tiktok/testing/post-detail-7603570874620382478.avatar-medium.jpg",
    import.meta.url,
  ),
);

async function setupGateway() {
  const backend = await createTestBackend();
  const gatewayFetch = withMemexApiRequests(fetch, [backend.stack.baseUrl]);
  const createdObjects: Array<{ bucket: string; path: string }> = [];
  const adminAccess = openObjectStorage({
    fetch: gatewayFetch,
    publicOrigin: backend.stack.baseUrl,
    serviceKey: backend.stack.serviceRoleKey,
  });

  onTestFinished(async () => {
    try {
      for (const { bucket, path } of createdObjects) {
        await adminAccess.objectStorage.remove({ bucket, paths: [path] });
      }
    } finally {
      await backend.close();
    }
  });

  const trackObject = (bucket: string, path: string) => {
    createdObjects.push({ bucket, path });
  };

  const readStoredObjectDirect = async (bucket: string, path: string) => {
    const encoded = [bucket, ...path.split("/")]
      .map(encodeURIComponent)
      .join("/");
    return gatewayFetch(
      `${backend.stack.baseUrl}${STORAGE_PREFIX}/object/${encoded}`,
      {
        headers: {
          "x-memex-key": backend.stack.serviceRoleKey,
          authorization: `Bearer ${backend.stack.serviceRoleKey}`,
        },
      },
    );
  };

  return {
    backend,
    gatewayFetch,
    adminAccess,
    trackObject,
    readStoredObjectDirect,
  };
}

/**
 * Proxies a real storage-gateway response, sends its real headers and first
 * byte, and holds the remaining body open until the caller disconnects.
 */
async function startHeldGatewayProxy(
  backendUrl: string,
  gatewayFetch: typeof fetch,
) {
  const closed = Promise.withResolvers<void>();
  let requests = 0;
  const server = createServer(async (request, response) => {
    requests += 1;
    response.on("close", () => closed.resolve());
    const chunks: Buffer[] = [];
    for await (const chunk of request) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    const headers = new Headers();
    for (const [key, value] of Object.entries(request.headers)) {
      if (value === undefined || key.toLowerCase() === "host") continue;
      headers.set(key, Array.isArray(value) ? value.join(", ") : value);
    }
    const upstream = await gatewayFetch(`${backendUrl}${request.url ?? ""}`, {
      method: request.method,
      headers,
      body: chunks.length > 0 ? Buffer.concat(chunks) : undefined,
    });
    const upstreamBytes = Buffer.from(await upstream.arrayBuffer());
    const contentType =
      upstream.headers.get("content-type") ?? "application/octet-stream";
    response.writeHead(upstream.status, { "content-type": contentType });
    if (upstreamBytes.length > 0) {
      response.write(upstreamBytes.subarray(0, 1));
    }
  });
  server.listen(0, "127.0.0.1");
  onTestFinished(() => {
    server.close();
    server.closeAllConnections();
  });
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("No HTTP port");
  return {
    origin: `http://127.0.0.1:${address.port}`,
    closed,
    countRequests: () => requests,
  };
}

it.each(["download", "signed URL"] as const)(
  "closes the connection of an interrupted %s read",
  async (read) => {
    const { backend, gatewayFetch, adminAccess, trackObject } =
      await setupGateway();
    const object = {
      bucket: CONTENT_BODIES_STORAGE_BUCKET,
      path: `test-object-storage/${crypto.randomUUID()}.pdf`,
    };
    const { error } = await adminAccess.objectStorage.upload({
      ...object,
      body: pdfBytes,
      contentType: "application/pdf",
      upsert: true,
    });
    expect(error).toBeNull();
    trackObject(object.bucket, object.path);

    const proxy = await startHeldGatewayProxy(
      backend.stack.baseUrl,
      gatewayFetch,
    );
    const answered = Promise.withResolvers<AbortSignal | null | undefined>();
    const { objectStorage: storage } = openObjectStorage({
      fetch: async (input, init) => {
        const response = await fetch(input, init);
        answered.resolve(init?.signal);
        return response;
      },
      publicOrigin: proxy.origin,
      serviceKey: backend.stack.serviceRoleKey,
    });

    const fiber = Effect.runFork<unknown, unknown>(
      read === "download"
        ? storage.downloadEffect(object)
        : storage.createSignedUrlEffect({ ...object, expiresIn: 60 }),
    );
    const signal = await answered.promise;
    await new Promise((resolve) => setImmediate(resolve));
    await Effect.runPromise(Fiber.interrupt(fiber));
    expect(signal?.aborted).toBe(true);
    await proxy.closed.promise;
  },
  60_000,
);

it("closes the connection when an error response body read is interrupted", async () => {
  const { backend, gatewayFetch } = await setupGateway();
  const proxy = await startHeldGatewayProxy(
    backend.stack.baseUrl,
    gatewayFetch,
  );
  const answered = Promise.withResolvers<{
    signal: AbortSignal | null | undefined;
    status: number;
  }>();
  const { objectStorage: storage } = openObjectStorage({
    fetch: async (input, init) => {
      const response = await fetch(input, init);
      answered.resolve({ signal: init?.signal, status: response.status });
      return response;
    },
    publicOrigin: proxy.origin,
    serviceKey: backend.stack.serviceRoleKey,
  });

  const fiber = Effect.runFork<unknown, unknown>(
    storage.downloadEffect({
      bucket: CONTENT_BODIES_STORAGE_BUCKET,
      path: `test-object-storage/missing-${crypto.randomUUID()}.pdf`,
    }),
  );
  const { signal, status } = await answered.promise;
  expect(status).toBeGreaterThanOrEqual(400);
  await new Promise((resolve) => setImmediate(resolve));
  await Effect.runPromise(Fiber.interrupt(fiber));
  expect(signal?.aborted).toBe(true);
  await proxy.closed.promise;
}, 60_000);

it("cancels a held body read when the openObjectReads signal aborts", async () => {
  const { backend, gatewayFetch, adminAccess, trackObject } =
    await setupGateway();
  const object = {
    bucket: CONTENT_BODIES_STORAGE_BUCKET,
    path: `test-object-storage/${crypto.randomUUID()}.pdf`,
  };
  const { error } = await adminAccess.objectStorage.upload({
    ...object,
    body: pdfBytes,
    contentType: "application/pdf",
    upsert: true,
  });
  expect(error).toBeNull();
  trackObject(object.bucket, object.path);

  const proxy = await startHeldGatewayProxy(
    backend.stack.baseUrl,
    gatewayFetch,
  );
  const answered = Promise.withResolvers<void>();
  const { openObjectReads } = openObjectStorage({
    fetch: async (input, init) => {
      const response = await fetch(input, init);
      answered.resolve();
      return response;
    },
    publicOrigin: proxy.origin,
    serviceKey: backend.stack.serviceRoleKey,
  });

  const controller = new AbortController();
  const readPromise = openObjectReads(controller.signal).download(object);
  await answered.promise;
  await new Promise((resolve) => setImmediate(resolve));
  controller.abort();
  await expect(readPromise).rejects.toThrow();
  await proxy.closed.promise;
}, 60_000);

it("persists and reads real objects across storage operations", async () => {
  const { backend, adminAccess, trackObject, readStoredObjectDirect } =
    await setupGateway();
  const storage = adminAccess.objectStorage;
  const runId = crypto.randomUUID();
  const pathA = `test-object-storage/${runId}/source.pdf`;
  const pathB = `test-object-storage/${runId}/moved.pdf`;
  const pathC = `test-object-storage/${runId}/signed-upload.html`;
  trackObject(CONTENT_BODIES_STORAGE_BUCKET, pathA);
  trackObject(CONTENT_BODIES_STORAGE_BUCKET, pathB);
  trackObject(CONTENT_BODIES_STORAGE_BUCKET, pathC);

  const uploaded = await storage.upload({
    bucket: CONTENT_BODIES_STORAGE_BUCKET,
    path: `/${pathA}/`,
    body: pdfBytes,
    contentType: "application/pdf",
    upsert: true,
  });
  expect(uploaded).toEqual({ data: { path: pathA }, error: null });

  const directAfterUpload = await readStoredObjectDirect(
    CONTENT_BODIES_STORAGE_BUCKET,
    pathA,
  );
  expect(directAfterUpload.status).toBe(200);
  expect(Buffer.from(await directAfterUpload.arrayBuffer())).toEqual(pdfBytes);

  const downloaded = await storage.download({
    bucket: CONTENT_BODIES_STORAGE_BUCKET,
    path: pathA,
  });
  expect(downloaded.error).toBeNull();
  expect(Buffer.from(await downloaded.data!.arrayBuffer())).toEqual(pdfBytes);

  const downloadedEffect = await Effect.runPromise(
    storage.downloadEffect({
      bucket: CONTENT_BODIES_STORAGE_BUCKET,
      path: pathA,
    }),
  );
  expect(downloadedEffect.error).toBeNull();
  expect(Buffer.from(await downloadedEffect.data!.arrayBuffer())).toEqual(
    pdfBytes,
  );

  const signed = await Effect.runPromise(
    storage.createSignedUrlEffect({
      bucket: CONTENT_BODIES_STORAGE_BUCKET,
      path: pathA,
      expiresIn: 60,
    }),
  );
  expect(signed.error).toBeNull();
  const signedResponse = await fetch(signed.data!.signedUrl);
  expect(signedResponse.status).toBe(200);
  expect(Buffer.from(await signedResponse.arrayBuffer())).toEqual(pdfBytes);

  const moved = await storage.move({
    bucket: CONTENT_BODIES_STORAGE_BUCKET,
    fromPath: pathA,
    toPath: pathB,
  });
  expect(moved.error).toBeNull();

  const directOldAfterMove = await readStoredObjectDirect(
    CONTENT_BODIES_STORAGE_BUCKET,
    pathA,
  );
  expect(directOldAfterMove.ok).toBe(false);
  const directNewAfterMove = await readStoredObjectDirect(
    CONTENT_BODIES_STORAGE_BUCKET,
    pathB,
  );
  expect(directNewAfterMove.status).toBe(200);
  expect(Buffer.from(await directNewAfterMove.arrayBuffer())).toEqual(pdfBytes);

  const signedUpload = await storage.createSignedUploadUrl({
    bucket: CONTENT_BODIES_STORAGE_BUCKET,
    path: pathC,
    upsert: true,
  });
  expect(signedUpload.error).toBeNull();
  expect(signedUpload.data?.path).toBe(pathC);
  expect(signedUpload.data?.token).toBeTruthy();

  const putResponse = await fetch(signedUpload.data!.signedUrl, {
    method: "PUT",
    headers: { "content-type": "text/html" },
    body: htmlBytes,
  });
  expect(putResponse.ok).toBe(true);

  const directAfterSignedUpload = await readStoredObjectDirect(
    CONTENT_BODIES_STORAGE_BUCKET,
    pathC,
  );
  expect(directAfterSignedUpload.status).toBe(200);
  expect(Buffer.from(await directAfterSignedUpload.arrayBuffer())).toEqual(
    htmlBytes,
  );

  const removed = await storage.remove({
    bucket: CONTENT_BODIES_STORAGE_BUCKET,
    paths: [pathB, pathC],
  });
  expect(removed.error).toBeNull();

  const directAfterRemoveB = await readStoredObjectDirect(
    CONTENT_BODIES_STORAGE_BUCKET,
    pathB,
  );
  const directAfterRemoveC = await readStoredObjectDirect(
    CONTENT_BODIES_STORAGE_BUCKET,
    pathC,
  );
  expect(directAfterRemoveB.ok).toBe(false);
  expect(directAfterRemoveC.ok).toBe(false);

  const buckets = await storage.listBuckets();
  expect(buckets.error).toBeNull();
  expect(buckets.data?.map((bucket) => bucket.name)).toEqual(
    expect.arrayContaining([CONTENT_BODIES_STORAGE_BUCKET, "images"]),
  );

  expect(
    storage.getPublicUrl({
      bucket: "images",
      path: `${runId}/avatar.webp`,
      transform: { width: 120, format: "origin" },
    }),
  ).toBe(
    `${backend.stack.baseUrl}${STORAGE_PUBLIC_IMAGE_RENDER_PATH}/images/${runId}/avatar.webp?width=120&format=origin`,
  );
}, 60_000);

it("downloads a real image through the authenticated transform route", async () => {
  const { backend, gatewayFetch, adminAccess, trackObject } =
    await setupGateway();
  const imagePath = `test-object-storage/${crypto.randomUUID()}/avatar.jpg`;
  trackObject("images", imagePath);

  const uploaded = await adminAccess.objectStorage.upload({
    bucket: "images",
    path: imagePath,
    body: imageBytes,
    contentType: "image/jpeg",
    upsert: true,
  });
  expect(uploaded).toEqual({ data: { path: imagePath }, error: null });

  const requestedUrls: string[] = [];
  const { objectStorage: observedStorage } = openObjectStorage({
    fetch: async (input, init) => {
      requestedUrls.push(typeof input === "string" ? input : input.toString());
      return gatewayFetch(input, init);
    },
    publicOrigin: backend.stack.baseUrl,
    serviceKey: backend.stack.serviceRoleKey,
  });

  const transformed = await Effect.runPromise(
    observedStorage.downloadEffect({
      bucket: "images",
      path: imagePath,
      transform: { width: 200, quality: 80 },
    }),
  );
  expect(requestedUrls).toHaveLength(1);
  const requestUrl = new URL(requestedUrls[0]!);
  expect(requestUrl.pathname).toBe(
    `${STORAGE_PREFIX}/render/image/authenticated/images/${imagePath}`,
  );
  expect(requestUrl.searchParams.get("width")).toBe("200");
  expect(requestUrl.searchParams.get("quality")).toBe("80");
  expect(transformed.error).toBeNull();
  expect(transformed.data).toBeInstanceOf(Blob);
  expect(transformed.data!.size).toBeGreaterThan(0);
}, 60_000);

it("returns structured ObjectStorageError for real gateway and network failures", async () => {
  const { backend, adminAccess } = await setupGateway();
  const missingResult = await adminAccess.objectStorage.download({
    bucket: CONTENT_BODIES_STORAGE_BUCKET,
    path: `test-object-storage/missing-${crypto.randomUUID()}.pdf`,
  });
  expect(missingResult.data).toBeNull();
  expect(missingResult.error).toBeInstanceOf(ObjectStorageError);
  expect(missingResult.error!.status).toBeGreaterThanOrEqual(400);
  expect(missingResult.error!.message.length).toBeGreaterThan(0);

  const { objectStorage: offlineStorage } = openObjectStorage({
    fetch: async () => {
      throw new TypeError("fetch failed");
    },
    publicOrigin: backend.stack.baseUrl,
    serviceKey: backend.stack.serviceRoleKey,
  });
  const networkError = await offlineStorage.download({
    bucket: CONTENT_BODIES_STORAGE_BUCKET,
    path: `test-object-storage/${crypto.randomUUID()}.pdf`,
  });
  expect(networkError.data).toBeNull();
  expect(networkError.error).toBeInstanceOf(ObjectStorageError);
  expect(networkError.error).toMatchObject({
    message: "fetch failed",
    status: 0,
    code: "NetworkError",
  });
}, 60_000);

it("keeps an accepted upload persisted when a caller read signal aborts", async () => {
  const {
    backend,
    gatewayFetch,
    adminAccess,
    trackObject,
    readStoredObjectDirect,
  } = await setupGateway();
  const runId = crypto.randomUUID();
  const readPath = `test-object-storage/${runId}/read.pdf`;
  const writePath = `test-object-storage/${runId}/written.html`;
  trackObject(CONTENT_BODIES_STORAGE_BUCKET, readPath);
  trackObject(CONTENT_BODIES_STORAGE_BUCKET, writePath);

  const { error: seedError } = await adminAccess.objectStorage.upload({
    bucket: CONTENT_BODIES_STORAGE_BUCKET,
    path: readPath,
    body: pdfBytes,
    contentType: "application/pdf",
    upsert: true,
  });
  expect(seedError).toBeNull();

  const proxy = await startHeldGatewayProxy(
    backend.stack.baseUrl,
    gatewayFetch,
  );
  const readAnswered = Promise.withResolvers<void>();
  const uploadStarted = Promise.withResolvers<void>();
  const releaseUpload = Promise.withResolvers<void>();

  const { openObjectReads } = openObjectStorage({
    fetch: async (input, init) => {
      const response = await fetch(input, init);
      readAnswered.resolve();
      return response;
    },
    publicOrigin: proxy.origin,
    serviceKey: backend.stack.serviceRoleKey,
  });
  const { objectStorage } = openObjectStorage({
    fetch: async (input, init) => {
      uploadStarted.resolve();
      await releaseUpload.promise;
      return gatewayFetch(input, init);
    },
    publicOrigin: backend.stack.baseUrl,
    serviceKey: backend.stack.serviceRoleKey,
  });

  const readController = new AbortController();
  const readPromise = openObjectReads(readController.signal).download({
    bucket: CONTENT_BODIES_STORAGE_BUCKET,
    path: readPath,
  });
  const uploadPromise = objectStorage.upload({
    bucket: CONTENT_BODIES_STORAGE_BUCKET,
    path: writePath,
    body: htmlBytes,
    contentType: "text/html",
    upsert: true,
  });

  await Promise.all([uploadStarted.promise, readAnswered.promise]);
  await new Promise((resolve) => setImmediate(resolve));
  readController.abort();
  await expect(readPromise).rejects.toThrow();
  await proxy.closed.promise;

  releaseUpload.resolve();
  await expect(uploadPromise).resolves.toEqual({
    data: { path: writePath },
    error: null,
  });

  const directWritten = await readStoredObjectDirect(
    CONTENT_BODIES_STORAGE_BUCKET,
    writePath,
  );
  expect(directWritten.status).toBe(200);
  expect(Buffer.from(await directWritten.arrayBuffer())).toEqual(htmlBytes);
}, 60_000);

it("returns a failure without a request for a relative object path", async () => {
  const { backend, gatewayFetch } = await setupGateway();
  let requests = 0;
  const { objectStorage: storage } = openObjectStorage({
    fetch: async (input, init) => {
      requests += 1;
      return gatewayFetch(input, init);
    },
    publicOrigin: backend.stack.baseUrl,
    serviceKey: backend.stack.serviceRoleKey,
  });
  const relative = {
    bucket: CONTENT_BODIES_STORAGE_BUCKET,
    path: "avatars/../secret",
  };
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
    storage.upload({
      ...relative,
      body: htmlBytes,
      contentType: "text/html",
    }),
  ).rejects.toThrow("Invalid storage object path");
  await expect(storage.createSignedUploadUrl(relative)).rejects.toThrow(
    "Invalid storage object path",
  );
  expect(requests).toBe(0);
}, 60_000);
