import { once } from "node:events";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { Effect } from "effect";
import { afterEach, describe, expect, test } from "vitest";
import { createSearchBackfillRuntime } from "./search-backfill-runtime";

const TOKEN = "worker-token";
let server: Server | undefined;

afterEach(() => server?.close());

/** Queues the backfill against a local server that stands in for both callees. */
async function queueBackfill(options: {
  openRouter?: { configured: boolean; restartRequired: boolean };
  status?: number;
}) {
  const requests: { path?: string; token?: string | string[] }[] = [];
  server = createServer((request, response) => {
    requests.push({
      path: request.url,
      token:
        request.headers["x-background-worker-token"] ??
        request.headers.authorization,
    });
    request.resume();
    response.writeHead(options.status ?? 200).end("{}");
  }).listen(0, "127.0.0.1");
  await once(server, "listening");
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const batches = [2_000, 1];
  let pdfsQueued = 0;
  const runtime = createSearchBackfillRuntime({
    functionsUrl: origin,
    backgroundWorkersUrl: origin,
    backgroundWorkerServiceToken: TOKEN,
    readSettings: () =>
      Effect.succeed({
        openRouter: options.openRouter ?? {
          configured: true,
          restartRequired: false,
        },
        memexServices: { connected: false },
      } as never),
    storage: {
      countUnembeddedContent: () => Effect.succeed(3),
      queueUnembeddedChunks: () => Effect.succeed(batches.shift()!),
      queueUnreadPdfPages: () => Effect.sync(() => (pdfsQueued += 1)),
    } as never,
  });
  const result = await Effect.runPromiseExit(runtime.queue());
  return { result, requests, batches, pdfsQueued };
}

describe("the search backfill", () => {
  test("queues every chunk and starts the embeddings and the PDF reading", async () => {
    const { result, requests, batches, pdfsQueued } = await queueBackfill({});

    expect(result._tag).toBe("Success");
    expect(batches).toEqual([]);
    expect(pdfsQueued).toBe(1);
    expect(requests).toEqual([
      { path: "/api/v1/functions/resume-content-processing", token: TOKEN },
      { path: "/run/pdf-ingestion", token: `Bearer ${TOKEN}` },
    ]);
  });

  test("leaves PDFs alone when nothing can read them", async () => {
    const { requests, pdfsQueued } = await queueBackfill({
      openRouter: { configured: false, restartRequired: false },
    });

    expect(pdfsQueued).toBe(0);
    expect(requests).toHaveLength(1);
  });

  test("waits for the restart that a new key needs", async () => {
    const { result, requests } = await queueBackfill({
      openRouter: { configured: true, restartRequired: true },
    });

    expect(result._tag).toBe("Success");
    expect(requests).toEqual([]);
  });

  test("fails when the functions do not start the work", async () => {
    const { result } = await queueBackfill({ status: 500 });

    expect(String(result)).toContain("HTTP 500");
  });
});
