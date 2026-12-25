import { Effect } from "effect";
import { once } from "node:events";
import { writeFile } from "node:fs/promises";
import {
  connect as connectTcp,
  createServer as createNetServer,
} from "node:net";
import {
  buildSegmentHlsFfmpegInputEffect,
  createConcurrencyLimiter,
} from "./hls-segment-download.mjs";
import {
  createBlockedRemoteUrlError,
  fetchPublicRemoteUrl,
  pickRemoteAddress,
  resolvePublicRemoteDestination,
} from "./remote-destination.mjs";
import { isFixtureFileUrl } from "./transcription-fixtures.mjs";
import {
  HLS_SEGMENT_DOWNLOAD_CONCURRENCY,
  HLS_SEGMENT_FETCH_TIMEOUT_MS,
} from "./worker-config.mjs";
import { attempt } from "./worker-effects.mjs";

const HLS_EGRESS_PROXY_MAX_HEAD_BYTES = 64 * 1024;
let hlsEgressProxyUrlPromise = null;

// ffmpeg resolves names and follows segment redirects on its own. For remote
// HLS it gets `http_proxy` pointing here, so every connection it opens, each
// redirect included, passes the remote URL policy and goes to a checked
// address. `https` reaches this proxy as CONNECT through ffmpeg's `httpproxy`.
async function openHlsEgressConnection(client, head) {
  const headEnd = head.indexOf("\r\n\r\n");
  const lineEnd = head.indexOf("\r\n");
  const [method, target, version] = head
    .subarray(0, lineEnd)
    .toString("latin1")
    .split(" ");
  const isConnect = method === "CONNECT";
  const url = new URL(isConnect ? `https://${target}/` : target);
  if (!isConnect && url.protocol !== "http:") {
    throw createBlockedRemoteUrlError();
  }

  const { addresses } = await resolvePublicRemoteDestination(url);
  const upstream = connectTcp({
    host: pickRemoteAddress(addresses) ?? url.hostname,
    port: Number(url.port) || (isConnect ? 443 : 80),
  });
  client.once("close", () => upstream.destroy());
  upstream.once("close", () => client.destroy());
  upstream.on("error", () => undefined);
  if (client.destroyed) upstream.destroy();
  await once(upstream, "connect");

  if (isConnect) {
    client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
    upstream.write(head.subarray(headEnd + 4));
  } else {
    upstream.write(
      Buffer.concat([
        Buffer.from(
          `${method} ${url.pathname}${url.search} ${version}`,
          "latin1",
        ),
        head.subarray(lineEnd),
      ]),
    );
  }
  client.pipe(upstream);
  upstream.pipe(client);
  client.resume();
}

function handleHlsEgressProxyConnection(client) {
  let head = Buffer.alloc(0);
  client.on("error", () => undefined);
  const onData = (chunk) => {
    head = Buffer.concat([head, chunk]);
    if (head.indexOf("\r\n\r\n") === -1) {
      if (head.length > HLS_EGRESS_PROXY_MAX_HEAD_BYTES) {
        client.destroy();
      }
      return;
    }
    client.off("data", onData);
    client.pause();
    openHlsEgressConnection(client, head).catch(() => {
      client.end(
        "HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n",
      );
    });
  };
  client.on("data", onData);
}

function getHlsEgressProxyUrl() {
  hlsEgressProxyUrlPromise ??= new Promise((resolvePromise, reject) => {
    const server = createNetServer(handleHlsEgressProxyConnection);
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.unref();
      resolvePromise(`http://127.0.0.1:${server.address().port}`);
    });
  }).catch((error) => {
    hlsEgressProxyUrlPromise = null;
    throw error;
  });
  return hlsEgressProxyUrlPromise;
}

// The playlist goes in on stdin so `file` can stay off the whitelist: ffmpeg
// applies that list to everything the playlist and its segments go on to open.
export function buildHlsFfmpegInput({
  mediaPlaylistUrl,
  playlistContents,
  playlistPath,
}) {
  return Effect.gen(function* () {
    if (isFixtureFileUrl(mediaPlaylistUrl)) {
      yield* attempt(() => writeFile(playlistPath, playlistContents, "utf8"));
      return {
        args: [
          "-protocol_whitelist",
          "file,http,https,tcp,tls",
          "-allowed_extensions",
          "ALL",
          "-i",
          playlistPath,
        ],
        env: undefined,
        stdinText: null,
      };
    }

    return {
      args: [
        "-protocol_whitelist",
        "pipe,http,https,httpproxy,tcp,tls,crypto",
        "-f",
        "hls",
        "-i",
        "pipe:0",
      ],
      env: {
        ...process.env,
        http_proxy: yield* attempt(getHlsEgressProxyUrl),
        no_proxy: "",
      },
      stdinText: playlistContents,
    };
  });
}

// One transcription downloads thousands of segments from one or two CDN hosts.
// Each host is resolved and checked once per request and every segment
// connection is pinned to those addresses, instead of one DNS lookup per
// segment (a failed lookup reads as a blocked URL).
export function createHlsSegmentDownloads() {
  const destinationsByOrigin = new Map();
  const resolveDestination = async (rawUrl) => {
    let url;
    try {
      url = new URL(rawUrl);
    } catch {
      throw createBlockedRemoteUrlError();
    }
    if (url.username || url.password) {
      throw createBlockedRemoteUrlError();
    }
    let destination = destinationsByOrigin.get(url.origin);
    if (!destination) {
      destination = resolvePublicRemoteDestination(url.origin);
      destinationsByOrigin.set(url.origin, destination);
    }
    return { url, addresses: (await destination).addresses };
  };
  return {
    fetchRemote: (url, init) =>
      fetchPublicRemoteUrl(url, init, resolveDestination),
    runInQueue: createConcurrencyLimiter(HLS_SEGMENT_DOWNLOAD_CONCURRENCY),
  };
}

export function buildSegmentHlsFfmpegInput(params) {
  return buildSegmentHlsFfmpegInputEffect({
    ...params,
    buildHlsFfmpegInput,
    isFixtureFileUrl,
    segmentTimeoutMs: HLS_SEGMENT_FETCH_TIMEOUT_MS,
  });
}
