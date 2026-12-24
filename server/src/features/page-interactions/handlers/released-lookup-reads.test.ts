import { readFileSync } from "node:fs";
import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, it, onTestFinished } from "vitest";
import { backendLogger } from "../../core/live/backend-logger";
import { createPageInteractionsService } from "../../core/live/create-page-interactions-service";
import { runFunctionHandler } from "../../core/handlers/handler-effect";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { RequestCancelledError } from "../../core/utils/boundary-effect";
import {
  fetchPdfProxy,
  fetchPdfProxyOptions,
  FetchPdfProxyLogic,
} from "./fetch-pdf-proxy";

const pdf = readFileSync(
  new URL("../testing/pdf-fixtures/2406.00693v2/source.pdf", import.meta.url),
);
const SOURCE = "https://arxiv.org/pdf/2406.00693v2";

/** The real proxy in front of a local server that answers for the PDF source. */
async function startPdfSource(options: {
  hold?: "answer" | "body";
  answer?: { status: number; headers: Record<string, string>; body: Buffer };
  range?: string;
}) {
  const requested = Promise.withResolvers<void>();
  const closed = Promise.withResolvers<void>();
  const server = createServer((_request, response) => {
    response.on("close", () => closed.resolve());
    if (options.hold === "answer") return requested.resolve();
    const {
      status = 200,
      headers = { "content-type": "application/pdf" },
      body = pdf,
    } = options.answer ?? {};
    response.writeHead(status, headers);
    if (options.hold === "body") return response.flushHeaders();
    response.end(body);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  onTestFinished(() => {
    server.close();
    server.closeAllConnections();
  });
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const controller = new AbortController();
  const logic = new FetchPdfProxyLogic({
    service: createPageInteractionsService({
      fetch,
      logger: backendLogger,
      firecrawl: { apiKey: "", baseUrl: "", maxConcurrency: 1 },
      // The safe transport refuses a local address, so the test replaces it.
      fetchOutboundResponse: async (_url, { headers, signal }) => {
        const response = await fetch(origin, { headers, signal });
        // The proxy checks the first bytes of a clone.
        const clone = response.clone.bind(response);
        response.clone = () => {
          requested.resolve();
          return clone();
        };
        return response;
      },
    }),
  });
  const deps = {
    request: new Request(
      `https://memex.test/fetch-pdf-proxy?url=${encodeURIComponent(SOURCE)}`,
      {
        signal: controller.signal,
        headers: options.range ? { range: options.range } : {},
      },
    ),
    pageInteractionsRuntimeWorkflow: {
      fetchPdfProxy: logic.execute.bind(logic),
    },
  } as unknown as FunctionHandlerDeps;
  const run = () =>
    runFunctionHandler({
      handler: fetchPdfProxy,
      input: {},
      deps,
      options: fetchPdfProxyOptions,
    });
  return { run, controller, requested, closed };
}

it.each(["answer", "body"] as const)(
  "closes the request to the PDF source when the caller leaves before the %s",
  async (hold) => {
    const { run, controller, requested, closed } = await startPdfSource({
      hold,
    });
    const result = run();
    await requested.promise;
    controller.abort();
    await expect(result).rejects.toBeInstanceOf(RequestCancelledError);
    await closed.promise;
  },
);

it("streams the complete PDF to a caller that stays", async () => {
  const { run } = await startPdfSource({});
  const response = await run();
  expect(response.status).toBe(200);
  expect(response.headers.get("x-pdf-proxy-source-url")).toBeTruthy();
  expect(Buffer.from(await response.arrayBuffer()).equals(pdf)).toBe(true);
});

const type = { "content-type": "application/pdf" };
it.each([
  {
    answer: "a failed status",
    source: { status: 404, headers: type, body: pdf },
    status: 502,
  },
  {
    answer: "another content type",
    source: {
      status: 200,
      headers: { "content-type": "text/html" },
      body: pdf,
    },
    status: 415,
  },
  {
    answer: "a file that is too large",
    source: {
      status: 200,
      headers: { ...type, "content-length": String(151 * 1024 * 1024) },
      body: pdf,
    },
    status: 413,
  },
  {
    answer: "bytes that are not a PDF",
    source: { status: 200, headers: type, body: pdf.subarray(100) },
    status: 415,
  },
  {
    answer: "a later range without its position",
    range: "bytes=100-",
    source: { status: 206, headers: type, body: pdf.subarray(100) },
    status: 415,
  },
  {
    answer: "a later range",
    range: "bytes=100-",
    source: {
      status: 206,
      headers: {
        ...type,
        "content-range": `bytes 100-${pdf.length - 1}/${pdf.length}`,
      },
      body: pdf.subarray(100),
    },
    status: 206,
  },
])(
  "answers $status when the source sends $answer",
  async ({ source, range, status }) => {
    const { run } = await startPdfSource({ answer: source, range });
    const response = await run();
    expect(response.status).toBe(status);
    const body = Buffer.from(await response.arrayBuffer());
    expect(body.equals(source.body)).toBe(status === 206);
  },
);
