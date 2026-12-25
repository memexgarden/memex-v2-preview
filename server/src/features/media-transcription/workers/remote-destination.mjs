import { Effect } from "effect";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { lookup } from "node:dns/promises";
import { createWriteStream } from "node:fs";
import http from "node:http";
import https from "node:https";
import { BlockList, isIP } from "node:net";
import { fetchPublicRemoteUrlEffect } from "./public-remote-fetch.mjs";
import { createBrotliDecompress, createGunzip, createInflate } from "node:zlib";
import { isFixtureFileUrl } from "./transcription-fixtures.mjs";
import { attempt, attemptSync, withTimeLimit } from "./worker-effects.mjs";

const BLOCKED_REMOTE_HOSTNAMES = new Set([
  "localhost",
  "host.docker.internal",
  "metadata.google.internal",
  "kubernetes.default.svc",
  "kubernetes.default.svc.cluster.local",
]);
const ALLOWED_REMOTE_PORTS = new Set(["", "80", "443"]);
const REMOTE_FETCH_MAX_REDIRECTS = 5;
const REMOTE_MEDIA_MAX_BYTES = 4 * 1024 * 1024 * 1024;
const REMOTE_MEDIA_FETCH_TIMEOUT_MS = 30 * 60 * 1000;
// One list per family: a BlockList also matches IPv4 addresses against its
// IPv4-mapped IPv6 rule (::ffff:0:0/96), which would block every IPv4 host.
const blockedRemoteIpv4Addresses = new BlockList();
const blockedRemoteIpv6Addresses = new BlockList();

for (const [network, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
]) {
  blockedRemoteIpv4Addresses.addSubnet(network, prefix, "ipv4");
}

for (const [network, prefix] of [
  ["::", 96],
  ["::ffff:0:0", 96],
  ["64:ff9b::", 96],
  ["64:ff9b:1::", 48],
  ["100::", 64],
  ["2001::", 23],
  ["2001:db8::", 32],
  ["2002::", 16],
  ["fc00::", 7],
  ["fe80::", 10],
  ["fec0::", 10],
  ["ff00::", 8],
]) {
  blockedRemoteIpv6Addresses.addSubnet(network, prefix, "ipv6");
}

export function createBlockedRemoteUrlError() {
  return Object.assign(new Error("Blocked remote media URL"), {
    statusCode: 422,
  });
}

function isBlockedRemoteAddress(address) {
  const family = isIP(address);
  if (family === 4) return blockedRemoteIpv4Addresses.check(address, "ipv4");
  if (family === 6) return blockedRemoteIpv6Addresses.check(address, "ipv6");
  return true;
}

// Read MEMEX_OUTBOUND_PRIVATE_HOSTS from the server environment for local
// and self-hosted media hosts.
function isConfiguredPrivateRemoteHost(url) {
  const configuredHosts = (process.env.MEMEX_OUTBOUND_PRIVATE_HOSTS ?? "")
    .split(",")
    .map((host) => host.trim().toLowerCase())
    .filter(Boolean);
  return (
    configuredHosts.includes(url.hostname.toLowerCase()) ||
    configuredHosts.includes(url.host.toLowerCase())
  );
}

async function lookupRemoteAddresses(hostname) {
  return isIP(hostname) !== 0
    ? [hostname]
    : lookup(hostname, { all: true, verbatim: true }).then(
        (records) => records.map((record) => record.address),
        () => [],
      );
}

// Returns the addresses that were checked, so the connection can be bound to
// them instead of resolving the name again. Configured private hosts are
// trusted by the operator and come back without addresses.
// The DNS lookup is its only wait. It is a Promise because the egress proxy of
// ffmpeg awaits it outside of an Effect.
export async function resolvePublicRemoteDestination(rawUrl) {
  let url;
  try {
    url = new URL(rawUrl);
  } catch {
    throw createBlockedRemoteUrlError();
  }

  if (
    (url.protocol !== "http:" && url.protocol !== "https:") ||
    url.username ||
    url.password
  ) {
    throw createBlockedRemoteUrlError();
  }
  if (isConfiguredPrivateRemoteHost(url)) {
    return { url, addresses: [] };
  }
  if (!ALLOWED_REMOTE_PORTS.has(url.port)) {
    throw createBlockedRemoteUrlError();
  }

  const hostname = url.hostname
    .toLowerCase()
    .replace(/\.$/, "")
    .replace(/^\[|\]$/g, "");
  if (
    !hostname ||
    BLOCKED_REMOTE_HOSTNAMES.has(hostname) ||
    hostname.endsWith(".local") ||
    hostname.endsWith(".internal") ||
    hostname.endsWith(".localhost")
  ) {
    throw createBlockedRemoteUrlError();
  }

  const addresses = await lookupRemoteAddresses(hostname);
  if (addresses.length === 0 || addresses.some(isBlockedRemoteAddress)) {
    throw createBlockedRemoteUrlError();
  }

  return { url, addresses };
}

export function pickRemoteAddress(addresses) {
  return addresses.find((address) => isIP(address) === 4) ?? addresses[0];
}

function decodeRemoteResponseBody(upstream, headers) {
  const encoding = headers.get("content-encoding")?.trim().toLowerCase();
  const decoder =
    encoding === "gzip"
      ? createGunzip()
      : encoding === "br"
        ? createBrotliDecompress()
        : encoding === "deflate"
          ? createInflate()
          : null;
  if (!decoder) return upstream;

  headers.delete("content-encoding");
  headers.delete("content-length");
  upstream.on("error", (error) => decoder.destroy(error));
  return upstream.pipe(decoder);
}

// One request hop, connected to a checked address. `init.signal` also ends the
// response body. Same transport as
// server/src/features/core/utils/safe-outbound-node-transport.ts.
function requestRemoteDestination({ url, addresses }, init) {
  return attempt(() => openRemoteRequest({ url, addresses }, init));
}

function openRemoteRequest({ url, addresses }, init) {
  return new Promise((resolvePromise, reject) => {
    const address = pickRemoteAddress(addresses);
    const family = address ? isIP(address) : 0;
    const headers = { "accept-encoding": "gzip, deflate, br" };
    new Headers(init.headers).forEach((value, name) => {
      if (name !== "accept-encoding") {
        headers[name] = value;
      }
    });
    const upstreamRequest = (url.protocol === "https:" ? https : http).request(
      url,
      {
        method: init.method ?? "GET",
        headers,
        agent: false,
        ...(address
          ? {
              lookup: (_hostname, options, callback) => {
                if (options.all) {
                  callback(null, [{ address, family }]);
                  return;
                }
                callback(null, address, family);
              },
            }
          : {}),
        signal: init.signal ?? undefined,
      },
      (upstream) => {
        // This runs on a later network event, outside the Promise
        // executor, so anything thrown here would crash the process.
        try {
          const status = upstream.statusCode ?? 502;
          if (status < 200 || status > 599) {
            throw new Error(
              `Remote server returned unsupported status ${status}`,
            );
          }
          const responseHeaders = new Headers();
          for (let index = 0; index < upstream.rawHeaders.length; index += 2) {
            responseHeaders.append(
              upstream.rawHeaders[index],
              upstream.rawHeaders[index + 1],
            );
          }
          if (init.method === "HEAD" || [204, 205, 304].includes(status)) {
            upstream.resume();
            resolvePromise(
              new Response(null, {
                status,
                headers: responseHeaders,
              }),
            );
            return;
          }
          resolvePromise(
            new Response(
              Readable.toWeb(
                decodeRemoteResponseBody(upstream, responseHeaders),
              ),
              {
                status,
                statusText: upstream.statusMessage,
                headers: responseHeaders,
              },
            ),
          );
        } catch (error) {
          upstream.destroy();
          reject(error);
        }
      },
    );
    upstreamRequest.on("error", reject);
    upstreamRequest.end();
  });
}

export function fetchPublicRemoteUrl(
  rawUrl,
  init = {},
  resolveDestination = resolvePublicRemoteDestination,
) {
  return fetchPublicRemoteUrlEffect(rawUrl, init, resolveDestination, {
    createBlockedRemoteUrlError,
    maxRedirects: REMOTE_FETCH_MAX_REDIRECTS,
    requestRemoteDestination,
  });
}

/** Writes a response body to a file, up to a size. Returns the size. */
export function saveResponseBody({
  body,
  createSizeError,
  maxBytes,
  outputPath,
}) {
  return Effect.suspend(() => {
    let totalBytes = 0;
    return attempt((signal) =>
      pipeline(
        Readable.fromWeb(body),
        async function* limitBytes(source) {
          for await (const chunk of source) {
            totalBytes += chunk.length;
            if (totalBytes > maxBytes) {
              throw createSizeError();
            }
            yield chunk;
          }
        },
        createWriteStream(outputPath),
        { signal },
      ),
    ).pipe(Effect.map(() => totalBytes));
  });
}

/** Saves a media file. `pathFor` gives its path for the type of the response. */
export function downloadRemoteMediaToFile({
  describeFailure = (status) => `Failed to download remote media (${status})`,
  mediaUrl,
  pathFor,
}) {
  return withTimeLimit(
    Effect.scoped(
      Effect.gen(function* () {
        const { response } = yield* fetchPublicRemoteUrl(mediaUrl);
        if (!response.ok || !response.body) {
          return yield* Effect.fail(
            new Error(describeFailure(response.status)),
          );
        }
        const contentType = response.headers.get("content-type");
        const outputPath = pathFor(contentType);
        yield* saveResponseBody({
          body: response.body,
          createSizeError: () => new Error("Remote media exceeded size limit"),
          maxBytes: REMOTE_MEDIA_MAX_BYTES,
          outputPath,
        });
        return { contentType, outputPath };
      }),
    ),
    {
      message: "Remote media download timed out",
      milliseconds: REMOTE_MEDIA_FETCH_TIMEOUT_MS,
    },
  );
}

// Segment URIs come from a stranger's playlist, and ffmpeg opens whatever they
// name. Fixture playlists are the only source allowed to reference local files.
export function assertHlsSegmentsAllowed({
  initSegmentUrl,
  mediaPlaylistUrl,
  segmentEntries,
}) {
  return Effect.gen(function* () {
    const segmentUrls = [
      ...(initSegmentUrl ? [initSegmentUrl] : []),
      ...segmentEntries.flatMap((segment) =>
        segment.initSegment
          ? [segment.initSegment.url, segment.url]
          : [segment.url],
      ),
    ];

    if (isFixtureFileUrl(mediaPlaylistUrl)) {
      if (!segmentUrls.every(isFixtureFileUrl)) {
        return yield* Effect.fail(createBlockedRemoteUrlError());
      }
      return;
    }

    const urlsByOrigin = yield* attemptSync(
      () =>
        new Map(
          segmentUrls.map((segmentUrl) => [
            new URL(segmentUrl).origin,
            segmentUrl,
          ]),
        ),
    );
    yield* Effect.forEach(
      urlsByOrigin.values(),
      (segmentUrl) => attempt(() => resolvePublicRemoteDestination(segmentUrl)),
      { concurrency: "unbounded", discard: true },
    );
  });
}
