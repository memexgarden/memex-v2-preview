import { Effect } from "effect";
import { io } from "./io.mjs";
import { createHash, createHmac } from "node:crypto";
import process from "node:process";

function sha256Hex(data) {
  return createHash("sha256").update(data).digest("hex");
}

function hmacSha256(key, data) {
  return createHmac("sha256", key).update(data).digest();
}

function encodeS3PathSegment(segment) {
  return encodeURIComponent(segment).replace(
    /[!'()*]/g,
    (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

function encodeS3Key(key) {
  return String(key).split("/").map(encodeS3PathSegment).join("/");
}

function unescapeXml(value) {
  return value
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

// Minimal AWS SigV4 path-style S3 client using Node built-ins only (no extra deps).
const s3Request = Effect.fnUntraced(function* ({
  endpoint,
  region = "us-east-1",
  accessKeyId,
  secretAccessKey,
  method,
  pathname,
  query = {},
  headers = {},
  body = Buffer.alloc(0),
}) {
  const base = new URL(endpoint);
  const canonicalPath = pathname.startsWith("/") ? pathname : `/${pathname}`;
  const queryEntries = Object.entries(query)
    .filter(([, value]) => value !== undefined && value !== null)
    .map(([k, v]) => [encodeS3PathSegment(k), encodeS3PathSegment(String(v))])
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const canonicalQuery = queryEntries.map(([k, v]) => `${k}=${v}`).join("&");

  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
  const dateStamp = amzDate.slice(0, 8);
  const payloadBuf = Buffer.isBuffer(body) ? body : Buffer.from(body);
  const payloadHash = sha256Hex(payloadBuf);

  const lowerHeaders = {
    host: base.host,
    "x-amz-content-sha256": payloadHash,
    "x-amz-date": amzDate,
  };
  for (const [k, v] of Object.entries(headers)) {
    if (v !== undefined && v !== null && String(v).length > 0) {
      lowerHeaders[k.toLowerCase()] = String(v).trim();
    }
  }

  const sortedHeaderNames = Object.keys(lowerHeaders).sort();
  const canonicalHeaders = sortedHeaderNames
    .map((name) => `${name}:${lowerHeaders[name]}\n`)
    .join("");
  const signedHeaders = sortedHeaderNames.join(";");

  const canonicalRequest = [
    method,
    canonicalPath,
    canonicalQuery,
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join("\n");

  const credentialScope = `${dateStamp}/${region}/s3/aws4_request`;
  const stringToSign = [
    "AWS4-HMAC-SHA256",
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join("\n");

  const kDate = hmacSha256(`AWS4${secretAccessKey}`, dateStamp);
  const kRegion = hmacSha256(kDate, region);
  const kService = hmacSha256(kRegion, "s3");
  const kSigning = hmacSha256(kService, "aws4_request");
  const signature = createHmac("sha256", kSigning)
    .update(stringToSign)
    .digest("hex");

  const authorization = `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;

  const requestHeaders = { ...lowerHeaders, authorization };
  delete requestHeaders.host;

  const url = `${base.origin}${canonicalPath}${canonicalQuery ? `?${canonicalQuery}` : ""}`;
  const response = yield* io((signal) =>
    fetch(url, {
      method,
      headers: requestHeaders,
      body: method === "GET" || method === "HEAD" ? undefined : payloadBuf,
      signal: AbortSignal.any([signal, AbortSignal.timeout(120_000)]),
    }),
  );
  return response;
});

const listS3Objects = Effect.fnUntraced(function* (s3Config) {
  const objects = [];
  let continuationToken = null;
  while (true) {
    const res = yield* s3Request({
      ...s3Config,
      method: "GET",
      pathname: `/${encodeS3PathSegment(s3Config.bucket)}`,
      query: {
        "list-type": "2",
        "max-keys": "1000",
        ...(continuationToken
          ? { "continuation-token": continuationToken }
          : {}),
      },
    });
    const xml = yield* io(() => res.text());
    if (!res.ok) {
      return yield* Effect.fail(
        new Error(
          `S3 ListObjectsV2 failed on ${s3Config.endpoint}/${s3Config.bucket} (${res.status}): ${xml.slice(0, 500)}`,
        ),
      );
    }
    const contentBlocks = xml.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g);
    for (const match of contentBlocks) {
      const block = match[1];
      const keyMatch = block.match(/<Key>([\s\S]*?)<\/Key>/);
      const sizeMatch = block.match(/<Size>(\d+)<\/Size>/);
      if (keyMatch) {
        objects.push({
          key: unescapeXml(keyMatch[1]),
          size: sizeMatch ? Number(sizeMatch[1]) : 0,
        });
      }
    }
    const truncated = /<IsTruncated>true<\/IsTruncated>/.test(xml);
    const nextMatch = xml.match(
      /<NextContinuationToken>([\s\S]*?)<\/NextContinuationToken>/,
    );
    if (!truncated || !nextMatch) break;
    continuationToken = unescapeXml(nextMatch[1]);
  }
  return objects;
});

const ensureS3Bucket = Effect.fnUntraced(function* (s3Config) {
  const head = yield* s3Request({
    ...s3Config,
    method: "HEAD",
    pathname: `/${encodeS3PathSegment(s3Config.bucket)}`,
  });
  if (head.ok) return;
  if (head.status !== 404) {
    const text = yield* io(() => head.text());
    return yield* Effect.fail(
      new Error(
        `S3 HeadBucket failed on ${s3Config.endpoint}/${s3Config.bucket} (${head.status}): ${text.slice(0, 400)}`,
      ),
    );
  }
  const create = yield* s3Request({
    ...s3Config,
    method: "PUT",
    pathname: `/${encodeS3PathSegment(s3Config.bucket)}`,
  });
  if (!create.ok && create.status !== 409) {
    const text = yield* io(() => create.text());
    return yield* Effect.fail(
      new Error(
        `S3 CreateBucket failed on ${s3Config.endpoint}/${s3Config.bucket} (${create.status}): ${text.slice(0, 400)}`,
      ),
    );
  }
});

export const copyS3Objects = Effect.fnUntraced(function* ({
  source,
  target,
  log = (line) => process.stdout.write(`[launcher:migrate] ${line}\n`),
}) {
  yield* ensureS3Bucket(target);
  const items = yield* listS3Objects(source);
  log(
    `Found ${items.length} object(s) in source bucket "${source.bucket}" (${source.endpoint}).`,
  );

  const copied = [];
  for (const item of items) {
    const getRes = yield* s3Request({
      ...source,
      method: "GET",
      pathname: `/${encodeS3PathSegment(source.bucket)}/${encodeS3Key(item.key)}`,
    });
    if (!getRes.ok) {
      const errText = yield* io(() => getRes.text());
      return yield* Effect.fail(
        new Error(
          `Failed to GET source object "${item.key}" (${getRes.status}): ${errText.slice(0, 400)}`,
        ),
      );
    }
    const body = Buffer.from(yield* io(() => getRes.arrayBuffer()));
    const contentType =
      getRes.headers.get("content-type") || "application/octet-stream";
    const cacheControl = getRes.headers.get("cache-control") || "";
    const contentDisposition = getRes.headers.get("content-disposition") || "";
    const contentEncoding = getRes.headers.get("content-encoding") || "";

    const putHeaders = {
      "content-type": contentType,
      ...(cacheControl ? { "cache-control": cacheControl } : {}),
      ...(contentDisposition
        ? { "content-disposition": contentDisposition }
        : {}),
      ...(contentEncoding ? { "content-encoding": contentEncoding } : {}),
    };
    for (const [headerName, headerValue] of getRes.headers.entries()) {
      if (headerName.toLowerCase().startsWith("x-amz-meta-")) {
        putHeaders[headerName.toLowerCase()] = headerValue;
      }
    }

    const putRes = yield* s3Request({
      ...target,
      method: "PUT",
      pathname: `/${encodeS3PathSegment(target.bucket)}/${encodeS3Key(item.key)}`,
      headers: putHeaders,
      body,
    });
    if (!putRes.ok) {
      const errText = yield* io(() => putRes.text());
      return yield* Effect.fail(
        new Error(
          `Failed to PUT target object "${item.key}" (${putRes.status}): ${errText.slice(0, 400)}`,
        ),
      );
    }
    copied.push({
      key: item.key,
      size: body.length,
      contentType,
      cacheControl,
    });
  }

  // Count target objects and record headers from successful HEAD requests for up to five copies.
  const targetItems = yield* listS3Objects(target);
  const verifiedSamples = [];
  for (const entry of copied.slice(0, 5)) {
    const headRes = yield* s3Request({
      ...target,
      method: "HEAD",
      pathname: `/${encodeS3PathSegment(target.bucket)}/${encodeS3Key(entry.key)}`,
    });
    if (!headRes.ok) {
      return yield* Effect.fail(
        new Error(
          `Verification HEAD failed for target object "${entry.key}" (${headRes.status}).`,
        ),
      );
    }
    verifiedSamples.push({
      key: entry.key,
      size: entry.size,
      sourceContentType: entry.contentType,
      targetContentType: headRes.headers.get("content-type") || "",
      sourceCacheControl: entry.cacheControl,
      targetCacheControl: headRes.headers.get("cache-control") || "",
    });
  }

  return {
    sourceCount: items.length,
    copiedCount: copied.length,
    targetCount: targetItems.length,
    verifiedSamples,
  };
});
