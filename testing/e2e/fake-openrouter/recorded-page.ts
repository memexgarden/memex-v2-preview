import { readFileSync } from "node:fs";
import dns from "node:dns/promises";
import http, { type IncomingMessage, type ServerResponse } from "node:http";
import https, { type RequestOptions } from "node:https";
import { syncBuiltinESMExports } from "node:module";
import path from "node:path";
import { duplexPair } from "node:stream";
import { urlToHttpOptions } from "node:url";
import { gunzipSync } from "node:zlib";
import capture from "../captures/wikipedia-crumpet.json" with { type: "json" };

const page = new URL(capture.request.url);
/** Only a public address passes the checks of the backend. HTTPS never connects to it. */
const PAGE_ADDRESS = { address: "93.184.216.34", family: 4 };

function readBody(): Buffer {
  // The preload is one file in the folder of the namespace, so it finds the
  // recording through the repository. Only core serves pages, and it has this.
  const root = process.env.MEMEX_REPO_ROOT;
  if (!root) throw new Error("MEMEX_REPO_ROOT is not set");
  return gunzipSync(
    readFileSync(
      path.join(root, "testing/e2e/captures", capture.response.gzipBodyFile),
    ),
  );
}

function answer(request: IncomingMessage, response: ServerResponse): void {
  try {
    if (request.method !== "GET" || request.url !== page.pathname) {
      throw new Error("no recorded page");
    }
    const body = readBody();
    response.writeHead(capture.response.status, capture.response.headers);
    response.end(body);
  } catch (error) {
    const message = `[fake-openrouter] ${request.method} ${page.origin}${request.url}: ${
      error instanceof Error ? error.message : String(error)
    }. Add it in testing/e2e/fake-openrouter.`;
    console.error(message);
    response.writeHead(400, { "content-type": "text/plain" }).end(message);
  }
}

const pageServer = http.createServer(answer);

/** A connection to the page server without the network. */
function connectToPageServer() {
  const [client, server] = duplexPair();
  pageServer.emit("connection", server);
  return client;
}

const isOptions = (value: unknown): value is RequestOptions =>
  value !== null && typeof value === "object" && !(value instanceof URL);

type RequestArguments = [
  target: string | URL | RequestOptions,
  ...rest: (RequestOptions | ((response: IncomingMessage) => void))[],
];

/**
 * Answers each HTTPS request to the host of the recorded page. `fetch` cannot
 * do this, because the backend checks and pins the address of an outside
 * server with `node:https` and `node:dns`. All other hosts stay live.
 */
export function replayRecordedPage(): void {
  const liveRequest = https.request as (
    ...input: RequestArguments
  ) => http.ClientRequest;
  const liveLookup = dns.lookup as (...input: unknown[]) => Promise<unknown>;

  https.request = ((...input: RequestArguments) => {
    const [target, ...rest] = input;
    const options = isOptions(target)
      ? target
      : { ...urlToHttpOptions(new URL(target)), ...rest.find(isOptions) };
    const host = options.servername ?? options.hostname ?? options.host;
    if (host !== page.hostname) return liveRequest(...input);
    return http.request(
      {
        ...options,
        protocol: "http:",
        agent: undefined,
        createConnection: connectToPageServer,
      },
      rest.find((entry) => typeof entry === "function"),
    );
  }) as typeof https.request;

  dns.lookup = ((hostname: string, ...rest: unknown[]) =>
    hostname === page.hostname
      ? Promise.resolve(
          rest.some((entry) => isOptions(entry) && "all" in entry && entry.all)
            ? [PAGE_ADDRESS]
            : PAGE_ADDRESS,
        )
      : liveLookup(hostname, ...rest)) as typeof dns.lookup;
  // The backend imports both functions by name.
  syncBuiltinESMExports();
}
