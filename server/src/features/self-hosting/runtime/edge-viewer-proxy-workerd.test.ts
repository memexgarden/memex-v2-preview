/**
 * The hosted viewer proxy in workerd, because Node lets a request read the
 * response of another request and a Worker does not. Only the network of the
 * Worker is replaced, by a server on this machine.
 */
import { randomUUID } from "node:crypto";
import { createServer, type ServerResponse } from "node:http";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { unstable_startWorker as startWorker } from "wrangler";
import { close, listen } from "./test-viewer-proxy-client";

const pageServer = createServer(async (_request, response) => {
  page.reached.resolve();
  await page.released.promise;
  page.answer(response);
});

let worker: Awaited<ReturnType<typeof startWorker>>;
let proxyUrl: URL;
let page: {
  reached: PromiseWithResolvers<void>;
  released: PromiseWithResolvers<void>;
  answer: (response: ServerResponse) => void;
};

beforeAll(async () => {
  const port = await listen(pageServer);
  worker = await startWorker({
    config: fileURLToPath(
      new URL(
        "../../../../services/cloudflare/edge-router/wrangler.local.toml",
        import.meta.url,
      ),
    ),
    entrypoint: fileURLToPath(
      new URL("./test-edge-router-worker.ts", import.meta.url),
    ),
    bindings: {
      TEST_PAGE_SERVER: {
        type: "plain_text",
        value: `http://127.0.0.1:${port}`,
      },
    },
    dev: {
      inspector: false,
      logLevel: "error",
      server: { hostname: "127.0.0.1", port: 0 },
      watch: false,
    },
  });
  await worker.ready;
  proxyUrl = new URL("/api/proxy", await worker.url);
}, 60_000);

afterAll(async () => {
  await worker.dispose();
  await close(pageServer);
});

beforeEach(() => {
  // The cache of the Worker outlives a test, so each test has its own page.
  proxyUrl.searchParams.set("url", `https://example.com/${randomUUID()}`);
  page = {
    reached: Promise.withResolvers(),
    released: Promise.withResolvers(),
    answer: (response) => response.end("page"),
  };
});

/** Gives the requests that share the page time to arrive before the answer. */
const releaseAfterArrival = async () => {
  await page.reached.promise;
  setTimeout(page.released.resolve, 300);
};

it.each([
  { kind: "a page", status: 200, contentType: "text/html" },
  { kind: "a style sheet", status: 200, contentType: "text/css" },
  { kind: "an image", status: 200, contentType: "image/png" },
  { kind: "a missing page", status: 404, contentType: "text/html" },
])(
  "answers each client that asks for $kind at the same time",
  async ({ status, contentType }) => {
    page.answer = (response) =>
      response.writeHead(status, { "content-type": contentType }).end("page");
    const answers = Promise.all(
      Array.from({ length: 3 }, async () => {
        const response = await fetch(proxyUrl);
        return { status: response.status, body: await response.text() };
      }),
    );
    await releaseAfterArrival();

    expect(await answers).toEqual(
      Array.from({ length: 3 }, () => ({ status, body: "page" })),
    );
  },
);

it.each([{ leaves: "first" }, { leaves: "second" }])(
  "answers the other client when the $leaves client leaves",
  async ({ leaves }) => {
    const client = new AbortController();
    const open = (name: string) =>
      fetch(proxyUrl, leaves === name ? { signal: client.signal } : {});
    const first = open("first");
    await page.reached.promise;
    const second = open("second");
    const [left, stays] =
      leaves === "first" ? [first, second] : [second, first];
    const leaving = expect(left).rejects.toThrow("aborted");
    setTimeout(() => client.abort(), 100);
    await leaving;
    await releaseAfterArrival();

    const response = await stays;
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("page");
  },
);
