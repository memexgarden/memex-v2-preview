import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import { BUCKETS, imageProcessingError, VALID_KEY } from "./config.mjs";
import { attemptSync } from "./effects.mjs";
import { errors, GatewayError } from "./errors.mjs";
import { ImageRenderLogic } from "./image-render-logic.mjs";
import { ImageRenderService } from "./image-render-service.mjs";
import { StorageGatewayLogic } from "./storage-gateway-logic.mjs";
import { StorageQuotaLogic } from "./storage-quota-logic.mjs";
import { StorageQuotaService } from "./storage-quota-service.mjs";
import { createObjectStore } from "./object-store.mjs";
import { readJson, readUpload, sendJson } from "./request.mjs";
import { sendObject, sendRenderedImage } from "./responses.mjs";
import { verifySignedToken } from "./tokens.mjs";
import { applyBackendNetworkDefaults } from "../../../launcher/network-defaults.mjs";

// Memex Storage Gateway: the storage HTTP API Memex clients and functions use,
// served from one bucket of any S3-compatible object store. Each Memex bucket
// is a key prefix in that S3 bucket: `<memex bucket>/<object name>`.
//
// Public paths: `/api/v1/storage/object/...` and
// `/api/v1/storage/render/image/...`.

const prefix = "/api/v1/storage";
// The launcher's watchdog kills a service 10 seconds after its stop signal,
// the shortest time of all ways to run this service.
const SHUTDOWN_TIMEOUT_MS = 9_000;
const hash = (value) => createHash("sha256").update(value).digest();

function parseIntegerParam(searchParams, name) {
  const raw = searchParams.get(name);
  if (raw === null || raw === "") return undefined;
  const trimmed = raw.trim();
  if (!/^-?\d+$/.test(trimmed)) {
    throw imageProcessingError(
      400,
      400,
      `Invalid image ${name}: expected an integer`,
    );
  }
  return Number.parseInt(trimmed, 10);
}

function parseTransform(searchParams) {
  const transform = {};
  const width = parseIntegerParam(searchParams, "width");
  const height = parseIntegerParam(searchParams, "height");
  const quality = parseIntegerParam(searchParams, "quality");
  const resize = searchParams.get("resize")?.trim() || undefined;
  const format = searchParams.get("format")?.trim() || undefined;
  if (width !== undefined) transform.width = width;
  if (height !== undefined) transform.height = height;
  if (resize !== undefined) transform.resize = resize;
  if (quality !== undefined) transform.quality = quality;
  if (format !== undefined) transform.format = format;
  return transform;
}

export function createStorageGatewayHandler(env = process.env) {
  const readOnly = env.MEMEX_STORAGE_READ_ONLY === "true";
  const authJwtSecret = env.MEMEX_STORAGE_SIGNING_KEY?.trim();
  const storageGatewaySecret =
    env.STORAGE_GATEWAY_SECRET?.trim() ||
    env.MEMEX_STORAGE_GATEWAY_SECRET?.trim() ||
    env.MEMEX_AUTH_GATEWAY_SECRET?.trim();
  const callers = JSON.parse(env.MEMEX_STORAGE_CALLER_HASHES || "{}");

  if (
    !authJwtSecret ||
    authJwtSecret.length < 24 ||
    !storageGatewaySecret ||
    storageGatewaySecret.length < 24 ||
    Object.keys(callers).length === 0
  ) {
    throw new Error("Storage gateway credential is missing");
  }

  const store = createObjectStore(env);
  const backgroundWorkersUrl =
    env.BACKGROUND_WORKERS_URL?.trim().replace(/\/+$/, "") || "";
  const backgroundWorkerServiceToken =
    env.MEMEX_STORAGE_WORKER_TOKEN?.trim() || "";
  if (backgroundWorkersUrl) void new URL(backgroundWorkersUrl);

  const imageRender = new ImageRenderLogic({
    store,
    renderer: new ImageRenderService({
      url: backgroundWorkersUrl,
      token: backgroundWorkerServiceToken,
    }),
  });
  const logic = new StorageGatewayLogic({
    storage: store,
    quota: new StorageQuotaLogic({
      storage: store,
      service: new StorageQuotaService({
        url: backgroundWorkersUrl,
        token: backgroundWorkerServiceToken,
      }),
    }),
    imageRender,
    authJwtSecret,
  });
  const proof = hash(storageGatewaySecret);

  function serviceCaller(req) {
    const bearer = /^Bearer\s+(\S+)$/i.exec(
      req.headers.authorization ?? "",
    )?.[1];
    const projectKey =
      typeof req.headers["x-memex-key"] === "string"
        ? req.headers["x-memex-key"]
        : undefined;
    const credential = bearer ?? projectKey;
    return credential ? callers[hash(credential).toString("hex")] : undefined;
  }

  function resolveBucket(bucket) {
    const config = BUCKETS.get(bucket);
    if (!config) throw errors.noSuchBucket();
    return config;
  }

  function validateObjectName(name) {
    if (
      !name ||
      !VALID_KEY.test(name) ||
      name.startsWith("/") ||
      name.split("/").some((part) => part === "." || part === "..")
    ) {
      throw errors.invalidKey(name);
    }
    return name;
  }

  function decodeObjectName(raw) {
    let name;
    try {
      name = decodeURIComponent(raw);
    } catch {
      throw errors.invalidKey(raw);
    }
    return validateObjectName(name);
  }

  function splitBucketPath(rest) {
    const slash = rest.indexOf("/");
    if (slash <= 0) throw errors.routeNotFound("", rest);
    const bucket = rest.slice(0, slash);
    return { bucket, name: decodeObjectName(rest.slice(slash + 1)) };
  }

  function readSignInput({ expiresIn, transform }) {
    if (!Number.isInteger(expiresIn) || expiresIn < 1) {
      throw errors.invalidRequest("body/expiresIn must be an integer >= 1");
    }
    if (transform) {
      throw errors.invalidRequest(
        "Signed URLs with image transformations are not supported",
      );
    }
    return expiresIn;
  }

  function readMoveInput(body, canAccess) {
    const sourceBucket = String(body.bucketId ?? "");
    const destinationBucket = String(body.destinationBucket ?? sourceBucket);
    if (!canAccess(sourceBucket) || !canAccess(destinationBucket))
      throw errors.noSuchKey();
    resolveBucket(sourceBucket);
    resolveBucket(destinationBucket);
    const sourceName = validateObjectName(String(body.sourceKey ?? ""));
    const destinationName = validateObjectName(
      String(body.destinationKey ?? ""),
    );
    return {
      source: { bucket: sourceBucket, name: sourceName },
      destination: { bucket: destinationBucket, name: destinationName },
    };
  }

  function readNames({ prefixes }) {
    if (!Array.isArray(prefixes) || prefixes.length === 0) {
      throw errors.invalidRequest(
        "body/prefixes must NOT have fewer than 1 items",
      );
    }
    return prefixes.map((value) =>
      attemptSync(() => validateObjectName(String(value))),
    );
  }

  const sendStoredObject = (req, res, { bucket, name, url }) =>
    logic
      .readObject({
        bucket,
        name,
        isHead: req.method === "HEAD",
        ifNoneMatch: req.headers["if-none-match"],
        ifModifiedSince: req.headers["if-modified-since"],
        range: req.headers.range,
        download: url.searchParams.get("download"),
      })
      .pipe(Effect.flatMap((object) => sendObject(res, object)));

  /**
   * Checks the address and the access of a request, and returns the work that
   * answers it. A read stops when the client leaves. A write does not.
   */
  function route(req, res) {
    const url = new URL(req.url ?? "/", "http://storage.invalid");
    if (url.pathname !== prefix && !url.pathname.startsWith(prefix + "/")) {
      return Effect.sync(() => res.writeHead(404).end());
    }
    const answer = (createBody) =>
      Effect.map((value) => sendJson(res, 200, createBody(value)));
    const method = req.method ?? "GET";
    const pathname = url.pathname.slice(prefix.length) || "/";
    const isRead = method === "GET" || method === "HEAD";
    const caller = serviceCaller(req);
    const service = caller && caller !== "memex_provider";
    const canAccess = (bucket) =>
      caller === "admin" ||
      (caller &&
        (caller === "memex_provider") === (bucket === "ai-runtime-state"));
    let match;

    if (pathname === "/status" && isRead) {
      return Effect.sync(() => res.writeHead(200).end());
    }

    if (pathname === "/bucket" && method === "GET") {
      const buckets = caller
        ? [...BUCKETS]
            .filter(([id]) => canAccess(id))
            .map(([id, config]) => ({
              id,
              name: id,
              public: config.public,
            }))
        : [];
      return Effect.sync(() => sendJson(res, 200, buckets));
    }

    if ((match = /^\/object\/sign\/(.+)$/.exec(pathname))) {
      const path = match[1];
      const { bucket, name } = splitBucketPath(path);
      resolveBucket(bucket);
      if (method === "POST") {
        if (!canAccess(bucket)) throw errors.noSuchKey();
        return readJson(req, readSignInput).pipe(
          Effect.flatMap((expiresIn) =>
            logic.signDownload({ bucket, name, expiresIn }),
          ),
          answer((token) => ({
            signedURL: `/object/sign/${path}?token=${token}`,
          })),
        );
      }
      if (isRead) {
        verifySignedToken(
          url.searchParams.get("token"),
          authJwtSecret,
          bucket,
          name,
          "download",
        );
        return sendStoredObject(req, res, { bucket, name, url });
      }
    }

    if (readOnly && !isRead) {
      return Effect.sync(() => res.writeHead(405).end());
    }

    if ((match = /^\/object\/upload\/sign\/(.+)$/.exec(pathname))) {
      const path = match[1];
      const { bucket, name } = splitBucketPath(path);
      resolveBucket(bucket);
      if (method === "POST") {
        if (!canAccess(bucket)) {
          throw errors.accessDenied(
            "new row violates row-level security policy",
          );
        }
        const upsert = req.headers["x-upsert"] === "true";
        return logic.signUpload({ bucket, name, upsert }).pipe(
          answer((token) => ({
            url: `/object/upload/sign/${path}?token=${token}`,
            token,
          })),
        );
      }
      if (method === "PUT") {
        const payload = verifySignedToken(
          url.searchParams.get("token"),
          authJwtSecret,
          bucket,
          name,
          "upload",
        );
        return readUpload(req, { bucket, name }).pipe(
          Effect.flatMap((upload) =>
            logic.putObject({
              bucket,
              name,
              upsert: payload.upsert === true,
              upload,
            }),
          ),
          answer(() => ({ Key: `${bucket}/${name}` })),
          Effect.uninterruptible,
        );
      }
    }

    if (
      (match = /^\/render\/image\/(public|authenticated)\/(.+)$/.exec(
        pathname,
      )) &&
      isRead
    ) {
      const { bucket, name } = splitBucketPath(match[2]);
      const config = resolveBucket(bucket);
      if (!config.public && (match[1] === "public" || !canAccess(bucket))) {
        throw match[1] === "public"
          ? errors.noSuchBucket()
          : errors.noSuchKey();
      }
      return logic
        .renderImage({
          bucket,
          name,
          accept:
            typeof req.headers.accept === "string"
              ? req.headers.accept
              : undefined,
          ifNoneMatch:
            typeof req.headers["if-none-match"] === "string"
              ? req.headers["if-none-match"]
              : undefined,
          readTransform: () => parseTransform(url.searchParams),
        })
        .pipe(
          Effect.flatMap(({ head, response }) =>
            sendRenderedImage({ method, res, head, response }),
          ),
        );
    }

    if ((match = /^\/object\/public\/(.+)$/.exec(pathname)) && isRead) {
      const { bucket, name } = splitBucketPath(match[1]);
      if (!resolveBucket(bucket).public) throw errors.noSuchBucket();
      return sendStoredObject(req, res, { bucket, name, url });
    }

    if (pathname === "/object/move" && method === "POST") {
      if (!service) throw errors.noSuchKey();
      return readJson(req, (body) => readMoveInput(body, canAccess)).pipe(
        Effect.flatMap((input) => logic.moveObject(input)),
        answer(() => ({ message: "Successfully moved" })),
        Effect.uninterruptible,
      );
    }

    if ((match = /^\/object\/([^/]+)$/.exec(pathname)) && method === "DELETE") {
      const bucket = match[1];
      resolveBucket(bucket);
      return readJson(req, readNames).pipe(
        Effect.flatMap((names) =>
          canAccess(bucket)
            ? logic.deleteObjects({ bucket, names })
            : Effect.succeed([]),
        ),
        answer((deleted) => deleted),
        Effect.uninterruptible,
      );
    }

    if ((match = /^\/object\/(?:authenticated\/)?(.+)$/.exec(pathname))) {
      const isAuthenticatedPath = pathname.startsWith("/object/authenticated/");
      const { bucket, name } = splitBucketPath(match[1]);
      const config = resolveBucket(bucket);
      if (isRead) {
        if (!config.public && !canAccess(bucket)) throw errors.noSuchKey();
        return sendStoredObject(req, res, { bucket, name, url });
      }
      if (!isAuthenticatedPath && (method === "POST" || method === "PUT")) {
        if (!canAccess(bucket)) {
          throw errors.accessDenied(
            "new row violates row-level security policy",
          );
        }
        const target = {
          bucket,
          name,
          owner: req.headers["x-memex-storage-owner"],
          sourceName: req.headers["x-memex-storage-source"]
            ? decodeObjectName(req.headers["x-memex-storage-source"])
            : undefined,
          upsert: method === "PUT" || req.headers["x-upsert"] === "true",
        };
        return readUpload(req, { bucket, name }).pipe(
          Effect.flatMap((upload) => logic.putObject({ ...target, upload })),
          answer(() => ({ Id: randomUUID(), Key: `${bucket}/${name}` })),
          Effect.uninterruptible,
        );
      }
      if (!isAuthenticatedPath && method === "DELETE") {
        if (!canAccess(bucket)) throw errors.noSuchKey();
        return logic.deleteObject({ bucket, name }).pipe(
          answer(() => ({ message: "Successfully deleted" })),
          Effect.uninterruptible,
        );
      }
    }

    throw errors.routeNotFound(method, pathname);
  }

  const running = new Set();

  function handleStorageGatewayRequest(req, res) {
    if (req.url === "/healthz" && req.method === "GET") {
      res.writeHead(200).end("ok");
      return;
    }
    const suppliedProof = req.headers["x-memex-storage-gateway-secret"];
    if (
      typeof suppliedProof !== "string" ||
      !timingSafeEqual(proof, hash(suppliedProof))
    ) {
      res.writeHead(403).end();
      return;
    }

    const client = new AbortController();
    const onClose = () => {
      if (!res.writableFinished) client.abort();
    };
    // The core loads this handler with the first request. The client of that
    // request can already have left.
    if (res.destroyed) onClose();
    else res.once("close", onClose);

    const request = Effect.runFork(
      attemptSync(() => route(req, res)).pipe(Effect.flatten, Effect.scoped),
      { signal: client.signal },
    );
    running.add(request);
    request.addObserver((exit) => {
      running.delete(request);
      if (Exit.isFailure(exit)) answerFailure({ req, res, cause: exit.cause });
    });
  }

  // A write goes on after its client left, so a closed server can still have
  // work that must finish before the process ends.
  handleStorageGatewayRequest.drain = Effect.gen(function* () {
    while (running.size > 0) yield* Fiber.awaitAll([...running]);
  });
  return handleStorageGatewayRequest;
}

function answerFailure({ req, res, cause }) {
  if (Cause.hasInterruptsOnly(cause) || res.headersSent) {
    res.destroy();
    return;
  }
  const error = Cause.squash(cause);
  if (error instanceof GatewayError) {
    if (error.body.code === "EntityTooLarge" && !req.readableEnded) {
      res.setHeader("connection", "close");
    }
    sendJson(res, error.httpStatus, error.body);
    return;
  }
  console.error("[storage-gateway] request failed:", error);
  sendJson(res, 500, {
    statusCode: "500",
    error: "Internal",
    message: "Internal server error",
    code: "InternalError",
  });
}

function createGatewayServer(handler) {
  const server = createServer(handler);
  // Keep headersTimeout strictly above keepAliveTimeout and bound
  // requestTimeout so large uploads are not cut short.
  server.keepAliveTimeout = 60_000;
  server.headersTimeout = 65_000;
  server.requestTimeout = 130_000;
  return server;
}

export function createStorageGatewayServer(env = process.env) {
  return createGatewayServer(createStorageGatewayHandler(env));
}

/** Takes no new requests and waits for the accepted ones. */
const stopServer = ({ server, handler }) => {
  const closed = Effect.callback((resume) => {
    server.close(() => resume(Effect.void));
  });
  // A connection that is busy now stays open for its next request.
  const closeIdleConnections = Effect.sync(() =>
    server.closeIdleConnections(),
  ).pipe(Effect.delay(100), Effect.forever);
  return Effect.raceFirst(closed, closeIdleConnections).pipe(
    Effect.andThen(handler.drain),
  );
};

const isEntrypoint =
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isEntrypoint) {
  applyBackendNetworkDefaults();
  process.on("unhandledRejection", (reason) => {
    console.error("[storage-gateway] unhandled promise rejection:", reason);
  });
  process.on("uncaughtExceptionMonitor", (error, origin) => {
    console.error(
      `[storage-gateway] uncaught exception monitor origin=${origin}:`,
      error,
    );
  });

  const handler = createStorageGatewayHandler(process.env);
  const server = createGatewayServer(handler);
  let stopping = false;
  function shutdown() {
    if (stopping) return;
    stopping = true;
    Effect.runFork(
      stopServer({ server, handler }).pipe(
        Effect.as(0),
        Effect.timeoutOrElse({
          duration: SHUTDOWN_TIMEOUT_MS,
          orElse: () =>
            Effect.sync(() => {
              console.error(
                "[storage-gateway] stopped before all accepted requests finished",
              );
              return 1;
            }),
        }),
        Effect.tap((code) => Effect.sync(() => process.exit(code))),
      ),
    );
  }
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);

  const host = process.env.HOST?.trim() || "::";
  server.listen({
    port: Number(process.env.PORT ?? 8080),
    host,
    ...(host === "::" ? { ipv6Only: false } : {}),
  });
}
