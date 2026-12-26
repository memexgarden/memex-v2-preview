/**
 * The origin queue of the self-hosted viewer proxy when a client disconnects,
 * over real HTTP. Only DNS answers and the target address of the outgoing
 * request are replaced, because the proxy refuses loopback targets.
 */
import {
  createServer,
  request as sendRequest,
  type ClientRequest,
  type Server,
  type ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { close, listen, requestProxy } from "./test-viewer-proxy-client";
import { createViewerProxyRuntime } from "./viewer-proxy-runtime";

const APP_ORIGIN = "https://memex.example.org";
const WIKIMEDIA_LIMIT = 3;

type OutgoingOptions = { hostname: string };

const network = vi.hoisted(() => ({ upstreamPort: 0 }));

vi.mock("node:dns/promises", async (importOriginal) => ({
  ...(await importOriginal<typeof import("node:dns/promises")>()),
  lookup: async () => [{ address: "93.184.215.14", family: 4 }],
}));

vi.mock("node:http", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:http")>();
  return {
    ...actual,
    request: (options: OutgoingOptions, listener: never) =>
      actual.request(
        options.hostname === "127.0.0.1"
          ? options
          : {
              ...options,
              hostname: "127.0.0.1",
              port: network.upstreamPort,
            },
        listener,
      ),
  };
});

let siteServer: Server;
let proxyServer: Server;
let host: string;
let handled: string[];
const reached = new Map<string, ServerResponse>();

beforeAll(async () => {
  siteServer = createServer((request, response) => {
    reached.set(request.url ?? "", response);
  });
  network.upstreamPort = await listen(siteServer);
  const runtime = createViewerProxyRuntime({
    discovery: { publicOrigin: APP_ORIGIN },
    allowedCorsOrigins: [],
    allowedExtensionOrigins: [],
    viewerProxyClearSiteData: false,
  });
  proxyServer = createServer((request, response) => {
    const url = new URL(request.url ?? "/", APP_ORIGIN);
    void runtime.handle({ request, response, url }).then(() => {
      handled.push(new URL(url.searchParams.get("url") ?? "").pathname);
    });
  });
  await listen(proxyServer);
});

afterAll(() => Promise.all([close(siteServer), close(proxyServer)]));

let hostNumber = 0;
beforeEach(() => {
  reached.clear();
  handled = [];
  // The queues belong to the process, so each test uses its own origin.
  hostNumber += 1;
  host = `queue-${hostNumber}.wikipedia.org`;
});

const proxy = (path: string) =>
  requestProxy({ server: proxyServer, targetUrl: `http://${host}${path}` });

function openProxyRequest(path: string): ClientRequest {
  const request = sendRequest({
    hostname: "127.0.0.1",
    port: (proxyServer.address() as AddressInfo).port,
    path: `/api/proxy?${new URLSearchParams({ url: `http://${host}${path}` })}`,
  });
  request.on("error", () => undefined);
  request.end();
  return request;
}

const answer = (path: string) =>
  reached.get(path)!.writeHead(200, { "content-type": "image/png" }).end(path);

async function fillOrigin(): Promise<ClientRequest[]> {
  const requests = Array.from({ length: WIKIMEDIA_LIMIT }, (_, index) =>
    openProxyRequest(`/active-${index}`),
  );
  await vi.waitFor(() => expect(reached.size).toBe(WIKIMEDIA_LIMIT));
  return requests;
}

/** Gives a request that the site must not get the time to arrive. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 50));

it("drops a queued request when its client disconnects", async () => {
  await fillOrigin();
  const cancelled = openProxyRequest("/cancelled");
  await settle();
  const next = proxy("/next");
  await settle();

  cancelled.destroy();
  await vi.waitFor(() => expect(handled).toEqual(["/cancelled"]));
  answer("/active-0");
  await vi.waitFor(() => expect(reached.has("/next")).toBe(true));
  answer("/next");

  expect((await next).body.toString()).toBe("/next");
  expect(reached.has("/cancelled")).toBe(false);
});

it("closes the upstream request of a disconnected client and serves the next one", async () => {
  const [active] = await fillOrigin();
  const next = proxy("/next");
  await settle();
  const upstreamClosed = new Promise((resolve) =>
    reached.get("/active-0")!.once("close", resolve),
  );

  active!.destroy();
  await upstreamClosed;
  await vi.waitFor(() => expect(reached.has("/next")).toBe(true));
  answer("/next");

  expect((await next).status).toBe(200);
});

it("serves the queue in order after an upstream request fails", async () => {
  await fillOrigin();
  const first = proxy("/first");
  await settle();
  const second = proxy("/second");
  await settle();

  reached.get("/active-0")!.destroy();
  await vi.waitFor(() => expect(reached.has("/first")).toBe(true));
  await settle();
  expect(reached.has("/second")).toBe(false);
  answer("/first");
  await vi.waitFor(() => expect(reached.has("/second")).toBe(true));
  answer("/second");

  expect(
    (await Promise.all([first, second])).map(({ status }) => status),
  ).toEqual([200, 200]);
});

it("closes the socket of a redirect whose body never ends", async () => {
  const page = proxy("/moved");
  await vi.waitFor(() => expect(reached.has("/moved")).toBe(true));
  const redirect = reached.get("/moved")!;
  const redirectClosed = new Promise((resolve) =>
    redirect.once("close", resolve),
  );
  redirect.writeHead(302, { location: "/final" }).write("moved");
  await vi.waitFor(() => expect(reached.has("/final")).toBe(true));
  answer("/final");

  expect((await page).body.toString()).toBe("/final");
  await redirectClosed;
});
