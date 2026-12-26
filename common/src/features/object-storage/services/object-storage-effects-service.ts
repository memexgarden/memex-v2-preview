import { Effect, Exit } from "effect";
import { combineSignals } from "../../core/utils/combine-signals";
import {
  MEMEX_PUBLIC_ENDPOINT_PATHS,
  STORAGE_PUBLIC_IMAGE_RENDER_PATH,
  STORAGE_PUBLIC_OBJECT_PATH,
} from "../../self-hosting/types";
import {
  type ObjectStorageEffectsServiceInterface,
  type ObjectStorageResult,
  type ObjectStorageTransform,
  type ObjectUpload,
  ObjectStorageError,
} from "../types";

// Memex object storage: the storage gateway's HTTP API, which keeps objects in
// an S3-compatible bucket. Results mirror the `{ data, error }` shape the
// storage callers already handle.

const DEFAULT_CACHE_CONTROL = "max-age=3600";

function normalizeObjectPath(path: string): string {
  return path.replace(/^\/|\/$/g, "").replace(/\/+/g, "/");
}

function encodeObjectPath(bucket: string, path: string): string {
  const segments = [bucket, ...normalizeObjectPath(path).split("/")];
  // Every segment must name an object path part, never a relative one.
  if (segments.some((segment) => segment === "." || segment === "..")) {
    throw new Error("Invalid storage object path");
  }
  return segments.map(encodeURIComponent).join("/");
}

// An invalid path is a failure that callers can handle, not a defect.
function encodeObjectPathEffect(
  bucket: string,
  path: string,
): Effect.Effect<string, unknown> {
  return Effect.try({
    try: () => encodeObjectPath(bucket, path),
    catch: (cause) => cause,
  });
}

function transformQuery(transform?: ObjectStorageTransform): string {
  if (!transform) return "";
  const query = new URLSearchParams();
  for (const key of [
    "width",
    "height",
    "resize",
    "quality",
    "format",
  ] as const) {
    const value = transform[key];
    if (value !== undefined) query.set(key, String(value));
  }
  const encoded = query.toString();
  return encoded ? `?${encoded}` : "";
}

function parseStorageError(status: number, text: string): ObjectStorageError {
  let body: { message?: string; statusCode?: string; code?: string } = {};
  try {
    body = JSON.parse(text);
  } catch {
    body = { message: text };
  }
  return new ObjectStorageError(
    body.message || `Storage request failed (${status})`,
    Number(body.statusCode) || status,
    body.code,
  );
}

export class ObjectStorageEffectsService implements ObjectStorageEffectsServiceInterface {
  constructor(
    private readonly deps: {
      fetch: typeof globalThis.fetch;
      // The public origin: signed and public URLs are built from it,
      // and `fetch` routes its storage paths to the storage gateway.
      publicOrigin: string;
      serviceKey: string;
    },
  ) {}

  private get storageUrl(): string {
    return `${this.deps.publicOrigin.replace(/\/+$/, "")}${MEMEX_PUBLIC_ENDPOINT_PATHS.storage}`;
  }

  private requestEffect<T>(
    path: string,
    init: Omit<RequestInit, "signal">,
    readBody: (response: Response) => Effect.Effect<T, unknown>,
  ): Effect.Effect<ObjectStorageResult<T>, unknown> {
    return Effect.acquireUseRelease(
      Effect.sync(() => new AbortController()),
      (controller) =>
        Effect.gen({ self: this }, function* () {
          const headers = new Headers(init.headers);
          headers.set("x-memex-key", this.deps.serviceKey);
          headers.set("authorization", `Bearer ${this.deps.serviceKey}`);
          const fetchResult = yield* Effect.tryPromise({
            try: (effectSignal) =>
              this.deps.fetch(`${this.storageUrl}${path}`, {
                ...init,
                headers,
                signal: combineSignals(controller.signal, effectSignal),
              }),
            catch: (error) =>
              new ObjectStorageError(
                error instanceof Error ? error.message : String(error),
                0,
                "NetworkError",
              ),
          }).pipe(Effect.result);
          if (fetchResult._tag === "Failure") {
            return { data: null, error: fetchResult.failure };
          }
          const response = fetchResult.success;
          if (!response.ok) {
            const text = yield* Effect.tryPromise({
              try: () => response.text(),
              catch: () => "",
            }).pipe(Effect.orElseSucceed(() => ""));
            return {
              data: null,
              error: parseStorageError(response.status, text),
            };
          }
          const data = yield* readBody(response);
          return { data, error: null };
        }),
      (controller, exit) =>
        Effect.sync(() => {
          // The fetch Effect finishes at headers while the response body can still be open.
          if (Exit.isFailure(exit)) controller.abort();
        }),
    );
  }

  private jsonEffect<T>(
    path: string,
    init: Omit<RequestInit, "signal">,
  ): Effect.Effect<ObjectStorageResult<T>, unknown> {
    return this.requestEffect(path, init, (response) =>
      Effect.tryPromise({
        try: () => response.json() as Promise<T>,
        catch: (error) => error,
      }),
    );
  }

  upload(
    params: ObjectUpload,
  ): Effect.Effect<ObjectStorageResult<{ path: string }>, unknown> {
    return Effect.gen({ self: this }, function* () {
      const path = normalizeObjectPath(params.path);
      const objectPath = yield* encodeObjectPathEffect(params.bucket, path);
      const result = yield* this.requestEffect(
        `/object/${objectPath}`,
        {
          method: "POST",
          headers: {
            "content-type": params.contentType,
            "cache-control": DEFAULT_CACHE_CONTROL,
            "x-upsert": String(params.upsert ?? false),
            ...(params.ownerUserId && {
              "x-memex-storage-owner": params.ownerUserId,
            }),
            ...(params.pendingSourcePath && {
              "x-memex-storage-source": encodeURIComponent(
                params.pendingSourcePath,
              ),
            }),
          },
          body: params.body as RequestInit["body"],
        },
        () => Effect.succeed({ path }),
      );
      return result;
    });
  }

  download(params: {
    bucket: string;
    path: string;
    transform?: ObjectStorageTransform;
  }): Effect.Effect<ObjectStorageResult<Blob>, unknown> {
    return Effect.gen({ self: this }, function* () {
      const objectPath = yield* encodeObjectPathEffect(
        params.bucket,
        params.path,
      );
      return yield* this.requestEffect(
        params.transform
          ? `/render/image/authenticated/${objectPath}${transformQuery(params.transform)}`
          : `/object/${objectPath}`,
        {},
        (response) =>
          Effect.tryPromise({
            try: () => response.blob(),
            catch: (error) => error,
          }),
      );
    });
  }

  remove(params: {
    bucket: string;
    paths: string[];
  }): Effect.Effect<ObjectStorageResult<unknown[]>, unknown> {
    return this.jsonEffect(`/object/${encodeURIComponent(params.bucket)}`, {
      method: "DELETE",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ prefixes: params.paths }),
    });
  }

  move(params: {
    bucket: string;
    fromPath: string;
    toPath: string;
  }): Effect.Effect<ObjectStorageResult<{ message: string }>, unknown> {
    return this.jsonEffect("/object/move", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        bucketId: params.bucket,
        sourceKey: normalizeObjectPath(params.fromPath),
        destinationKey: normalizeObjectPath(params.toPath),
      }),
    });
  }

  createSignedUrl(params: {
    bucket: string;
    path: string;
    expiresIn: number;
  }): Effect.Effect<ObjectStorageResult<{ signedUrl: string }>, unknown> {
    return Effect.gen({ self: this }, function* () {
      const objectPath = yield* encodeObjectPathEffect(
        params.bucket,
        params.path,
      );
      const result = yield* this.jsonEffect<{ signedURL: string }>(
        `/object/sign/${objectPath}`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ expiresIn: params.expiresIn }),
        },
      );
      if (result.error) return result;
      return {
        data: {
          signedUrl: this.storageUrl + result.data.signedURL,
        },
        error: null,
      };
    });
  }

  createSignedUploadUrl(params: {
    bucket: string;
    path: string;
    upsert?: boolean;
  }): Effect.Effect<
    ObjectStorageResult<{ signedUrl: string; token: string; path: string }>,
    unknown
  > {
    return Effect.gen({ self: this }, function* () {
      const path = normalizeObjectPath(params.path);
      const objectPath = yield* encodeObjectPathEffect(params.bucket, path);
      const result = yield* this.jsonEffect<{ url: string; token: string }>(
        `/object/upload/sign/${objectPath}`,
        {
          method: "POST",
          headers: { "x-upsert": String(params.upsert ?? false) },
        },
      );
      if (result.error) return result;
      const signedUrl = yield* Effect.try({
        try: () => new URL(this.storageUrl + result.data.url),
        catch: (cause) => cause,
      });
      return {
        data: {
          signedUrl: signedUrl.toString(),
          token: result.data.token,
          path,
        },
        error: null,
      };
    });
  }

  getPublicUrl(params: {
    bucket: string;
    path: string;
    transform?: ObjectStorageTransform;
  }): string {
    const origin = this.deps.publicOrigin.replace(/\/+$/, "");
    const prefix = params.transform
      ? STORAGE_PUBLIC_IMAGE_RENDER_PATH
      : STORAGE_PUBLIC_OBJECT_PATH;
    return `${origin}${prefix}/${encodeObjectPath(params.bucket, params.path)}${transformQuery(params.transform)}`;
  }

  listBuckets(): Effect.Effect<
    ObjectStorageResult<Array<{ id: string; name: string; public: boolean }>>,
    unknown
  > {
    return this.jsonEffect("/bucket", { method: "GET" });
  }
}
