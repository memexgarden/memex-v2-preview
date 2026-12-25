import * as Effect from "effect/Effect";
import { attempt, attemptSync } from "./effects.mjs";
import { errors } from "./errors.mjs";

const READ_TIMEOUT_MS = 30_000;
// Keep an interrupted mutation bounded well below the reservation's
// reconciliation window, including the copy and delete phases of a move.
const MUTATION_TIMEOUT_MS = 90_000;
const RENDER_SOURCE_URL_TTL_SECONDS = 600;
// Objects keep the type the uploader declared and are served on the app
// origin, so only inert media types render inline. The hosted edge router
// applies the same policy to public requests.
const INLINE_ASSET_MIME_TYPE =
  /^(?:image\/(?:avif|bmp|gif|jpeg|png|webp|x-icon|vnd\.microsoft\.icon)|(?:audio|video)\/[a-z0-9.+-]+)$/;
const ASSET_CONTENT_SECURITY_POLICY =
  "default-src 'none'; style-src 'unsafe-inline'; sandbox";
function readS3Config(env) {
  const value = (name) => env[name]?.trim() || "";
  const forcePathStyle = value("MEMEX_S3_FORCE_PATH_STYLE").toLowerCase();
  if (!["", "true", "false"].includes(forcePathStyle)) {
    throw new Error("MEMEX_S3_FORCE_PATH_STYLE must be true or false");
  }
  const config = {
    endpoint: value("MEMEX_S3_ENDPOINT"),
    region: value("MEMEX_S3_REGION"),
    bucket: value("MEMEX_S3_BUCKET"),
    accessKeyId: value("MEMEX_S3_ACCESS_KEY_ID"),
    secretAccessKey: value("MEMEX_S3_SECRET_ACCESS_KEY"),
    forcePathStyle: forcePathStyle === "true",
  };
  for (const [name, field] of [
    ["MEMEX_S3_REGION", "region"],
    ["MEMEX_S3_BUCKET", "bucket"],
    ["MEMEX_S3_ACCESS_KEY_ID", "accessKeyId"],
    ["MEMEX_S3_SECRET_ACCESS_KEY", "secretAccessKey"],
  ]) {
    if (!config[field]) throw new Error(`${name} is missing`);
  }
  if (config.endpoint) void new URL(config.endpoint);
  return config;
}

function s3Status(error) {
  return error?.$metadata?.httpStatusCode;
}

function isS3NotFound(error) {
  return (
    s3Status(error) === 404 ||
    error?.name === "NotFound" ||
    error?.name === "NoSuchKey"
  );
}

function describeObject(object, { name, download }) {
  const headers = {
    "content-type": object.ContentType ?? "application/octet-stream",
    "cache-control": object.CacheControl ?? "no-cache",
    "accept-ranges": "bytes",
    ...(object.ContentLength !== undefined
      ? { "content-length": String(object.ContentLength) }
      : {}),
    ...(object.ETag ? { etag: object.ETag } : {}),
    ...(object.LastModified
      ? { "last-modified": object.LastModified.toUTCString() }
      : {}),
    ...(object.ContentRange ? { "content-range": object.ContentRange } : {}),
  };
  if (download !== null) {
    const filename = download || name.split("/").at(-1);
    headers["content-disposition"] =
      `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`;
  }
  const mimeType = headers["content-type"].split(";")[0].trim().toLowerCase();
  headers["content-security-policy"] = ASSET_CONTENT_SECURITY_POLICY;
  headers["x-content-type-options"] = "nosniff";
  // The declared type stays: internal readers take it from the response.
  if (!INLINE_ASSET_MIME_TYPE.test(mimeType)) {
    headers["content-disposition"] ??= "attachment";
  }
  return headers;
}

// Memex objects in one S3 bucket, each Memex bucket a key prefix in it.
export function createObjectStore(env) {
  const s3Config = readS3Config(env);
  // The S3 SDK loads with the first object request, not with the gateway:
  // the bucket list and status routes never reach S3.
  let clientPromise = null;
  const loadS3 = attempt(
    () =>
      (clientPromise ??= import("@aws-sdk/client-s3").then((sdk) => ({
        sdk,
        s3: new sdk.S3Client({
          ...(s3Config.endpoint ? { endpoint: s3Config.endpoint } : {}),
          region: s3Config.region,
          forcePathStyle: s3Config.forcePathStyle,
          credentials: {
            accessKeyId: s3Config.accessKeyId,
            secretAccessKey: s3Config.secretAccessKey,
          },
          // Many S3-compatible stores reject the SDK's default trailing checksums.
          requestChecksumCalculation: "WHEN_REQUIRED",
          responseChecksumValidation: "WHEN_REQUIRED",
        }),
      }))),
  );
  const s3Bucket = s3Config.bucket;
  const objectKey = (bucket, name) => `${bucket}/${name}`;

  /** One request whose answer has no body that a caller reads later. */
  const send = (createCommand, { timeoutMs, signal: owner }) =>
    Effect.flatMap(loadS3, ({ sdk, s3 }) =>
      attempt((signal) =>
        s3.send(createCommand(sdk), {
          abortSignal: AbortSignal.any([
            signal,
            AbortSignal.timeout(timeoutMs),
            ...(owner ? [owner] : []),
          ]),
        }),
      ),
    );

  /** One page of the sizes under a prefix, and the token of the next page. */
  const listObjectSizes = Effect.fnUntraced(function* (prefix, pageToken) {
    const page = yield* send(
      (sdk) =>
        new sdk.ListObjectsV2Command({
          Bucket: s3Bucket,
          Prefix: prefix,
          ContinuationToken: pageToken,
        }),
      { timeoutMs: READ_TIMEOUT_MS },
    );
    const objects = page.Contents ?? [];
    if (
      objects.some(
        (object) =>
          !object.Key?.startsWith(prefix) || !Number.isSafeInteger(object.Size),
      )
    ) {
      return yield* Effect.fail(new Error("Invalid storage inventory"));
    }
    return {
      items: objects.map(({ Key: key, Size: size }) => ({ key, size })),
      nextPageToken: page.NextContinuationToken,
    };
  });

  const headObject = (bucket, name) =>
    send(
      (sdk) =>
        new sdk.HeadObjectCommand({
          Bucket: s3Bucket,
          Key: objectKey(bucket, name),
        }),
      { timeoutMs: READ_TIMEOUT_MS },
    ).pipe(
      Effect.catch((error) =>
        isS3NotFound(error) ? Effect.succeed(null) : Effect.fail(error),
      ),
    );

  const signRenderSourceUrl = Effect.fnUntraced(function* (bucket, name) {
    const { sdk, s3 } = yield* loadS3;
    const { getSignedUrl } = yield* attempt(
      () => import("@aws-sdk/s3-request-presigner"),
    );
    return yield* attempt(() =>
      getSignedUrl(
        s3,
        new sdk.GetObjectCommand({
          Bucket: s3Bucket,
          Key: objectKey(bucket, name),
        }),
        { expiresIn: RENDER_SOURCE_URL_TTL_SECONDS },
      ),
    );
  });

  const putObject = (bucket, name, upsert, upload) =>
    send(
      (sdk) =>
        new sdk.PutObjectCommand({
          Bucket: s3Bucket,
          Key: objectKey(bucket, name),
          Body: upload.body,
          ContentLength: upload.contentLength,
          ContentType: upload.contentType,
          CacheControl: upload.cacheControl,
          ...(upsert ? {} : { IfNoneMatch: "*" }),
        }),
      { timeoutMs: MUTATION_TIMEOUT_MS, signal: upload.incomplete },
    ).pipe(
      Effect.mapError((error) =>
        !upsert && s3Status(error) === 412 ? errors.duplicate() : error,
      ),
    );

  /** The object of a scope. Its body and its connection close with the scope. */
  const readObject = Effect.fnUntraced(function* ({
    bucket,
    name,
    isHead,
    ifNoneMatch,
    ifModifiedSince,
    range,
    download,
  }) {
    const input = {
      Bucket: s3Bucket,
      Key: objectKey(bucket, name),
      ...(ifNoneMatch ? { IfNoneMatch: ifNoneMatch } : {}),
      ...(ifModifiedSince
        ? { IfModifiedSince: new Date(ifModifiedSince) }
        : {}),
    };
    const { sdk, s3 } = yield* loadS3;
    const released = yield* Effect.abortSignal;
    const opened = yield* attempt(() =>
      s3.send(
        isHead
          ? new sdk.HeadObjectCommand(input)
          : new sdk.GetObjectCommand({
              ...input,
              ...(range ? { Range: range } : {}),
            }),
        { abortSignal: released },
      ),
    ).pipe(
      // The limit ends with the headers: a large download can take longer.
      Effect.timeoutOrElse({
        duration: READ_TIMEOUT_MS,
        orElse: () =>
          Effect.fail(new Error("The object store did not answer in time")),
      }),
      Effect.map((object) => ({ object })),
      Effect.catch((error) => {
        if (s3Status(error) === 304) return Effect.succeed({ status: 304 });
        if (isS3NotFound(error)) return Effect.fail(errors.noSuchKey());
        if (s3Status(error) === 416) return Effect.fail(errors.invalidRange());
        return Effect.fail(error);
      }),
    );
    if (!opened.object) return opened;
    const { object } = opened;
    return {
      status: object.ContentRange ? 206 : 200,
      headers: yield* attemptSync(() =>
        describeObject(object, { name, download }),
      ),
      body: isHead ? undefined : object.Body,
    };
  });

  const deleteObject = (bucket, name) =>
    send(
      (sdk) =>
        new sdk.DeleteObjectCommand({
          Bucket: s3Bucket,
          Key: objectKey(bucket, name),
        }),
      { timeoutMs: MUTATION_TIMEOUT_MS },
    );

  const moveObject = Effect.fnUntraced(function* (source, destination) {
    yield* send(
      (sdk) =>
        new sdk.CopyObjectCommand({
          Bucket: s3Bucket,
          Key: objectKey(destination.bucket, destination.name),
          CopySource: `${s3Bucket}/${objectKey(source.bucket, source.name)
            .split("/")
            .map(encodeURIComponent)
            .join("/")}`,
        }),
      { timeoutMs: MUTATION_TIMEOUT_MS },
    );
    yield* deleteObject(source.bucket, source.name);
  });

  return {
    headObject,
    listObjectSizes,
    putObject,
    readObject,
    signRenderSourceUrl,
    deleteObject,
    moveObject,
  };
}
