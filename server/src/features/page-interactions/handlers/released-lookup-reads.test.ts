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
async function startPdfSource(options: { hold: boolean }) {
  const requested = Promise.withResolvers<void>();
  const closed = Promise.withResolvers<void>();
  const server = createServer((_request, response) => {
    requested.resolve();
    response.on("close", () => closed.resolve());
    if (options.hold) return;
    response.writeHead(200, { "content-type": "application/pdf" });
    response.end(pdf);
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
      fetchOutboundResponse: (_url, { headers, signal }) =>
        fetch(origin, { headers, signal }),
    }),
  });
  const deps = {
    request: new Request(
      `https://memex.test/fetch-pdf-proxy?url=${encodeURIComponent(SOURCE)}`,
      { signal: controller.signal },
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

it("closes the request to the PDF source when the caller leaves", async () => {
  const { run, controller, requested, closed } = await startPdfSource({
    hold: true,
  });
  const result = run();
  await requested.promise;
  controller.abort();
  await expect(result).rejects.toBeInstanceOf(RequestCancelledError);
  await closed.promise;
});

it("streams the complete PDF to a caller that stays", async () => {
  const { run } = await startPdfSource({ hold: false });
  const response = await run();
  expect(response.status).toBe(200);
  expect(response.headers.get("x-pdf-proxy-source-url")).toBeTruthy();
  expect(Buffer.from(await response.arrayBuffer()).equals(pdf)).toBe(true);
});
