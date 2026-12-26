import { createServer, type RequestListener, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { MemoryLoggerService } from "@app/common/features/core/services/memory-logger-service";
import { expect, onTestFinished, test, vi } from "vitest";
import { resolveApiRouting } from "./api-routing";

const ORIGIN = "http://127.0.0.1:1";

function listen(server: Server, port = 0): Promise<number> {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () =>
      resolve((server.address() as AddressInfo).port),
    );
  });
}

/** A functions service that sleeps: its port refuses connections until wake(). */
async function createSleepingService() {
  const reserved = createServer();
  const port = await listen(reserved);
  await new Promise((resolve) => reserved.close(resolve));
  const sent: string[] = [];
  const logger = new MemoryLoggerService();
  const routing = resolveApiRouting(
    (name) =>
      ({
        MEMEX_API_URL: ORIGIN,
        ALWAYS_ON_FUNCTIONS_ORIGIN: ORIGIN,
        SERVERLESS_FUNCTIONS_ORIGIN: `http://127.0.0.1:${port}`,
      })[name],
  );
  const request = routing.clientFetch((input, init) => {
    sent.push(new URL(input instanceof Request ? input.url : input).pathname);
    return fetch(input, init);
  }, logger);
  return {
    sent,
    logger,
    functionsUrl: routing.serverlessFunctionsUrl,
    call: (init?: RequestInit, query = "") =>
      request(`${routing.serverlessFunctionsUrl}/get-view${query}`, init),
    wake: async (listener: RequestListener) => {
      const server = createServer(listener);
      onTestFinished(() => {
        server.closeAllConnections();
        server.close();
      });
      await listen(server, port);
    },
  };
}

test("an aborted call closes a ping that has no answer", async () => {
  const service = await createSleepingService();
  const pinged = Promise.withResolvers<void>();
  const closed = Promise.withResolvers<number>();
  const caller = new AbortController();
  const outcome = service
    .call({ signal: caller.signal })
    .catch((error: unknown) => error);
  await service.wake((request) => {
    pinged.resolve();
    request.socket.once("close", () => closed.resolve(performance.now()));
  });
  await pinged.promise;
  const reason = new Error("The reader left");
  const abortedAt = performance.now();

  caller.abort(reason);

  expect(await outcome).toBe(reason);
  // The ping's own limit is two seconds.
  expect((await closed.promise) - abortedAt).toBeLessThan(1_000);
  const sent = service.sent.length;
  await new Promise((resolve) => setTimeout(resolve, 600));
  expect(service.sent).toHaveLength(sent);
});

test("a request that was refused is sent once more after the service wakes", async () => {
  const service = await createSleepingService();
  const received: string[] = [];
  const outcome = service.call({ method: "POST", body: "{}" });
  await vi.waitFor(() => expect(service.sent).toContain("/ping"));
  await service.wake((request, response) => {
    received.push(`${request.method} ${request.url}`);
    response.end("ok");
  });

  expect((await outcome).status).toBe(200);

  expect(received).toEqual(["GET /ping", "POST /api/v1/functions/get-view"]);
});

test("the wake log names the function without the query of the call", async () => {
  const service = await createSleepingService();
  const outcome = service.call(undefined, "?token=private");
  await vi.waitFor(() => expect(service.sent).toContain("/ping"));
  await service.wake((_request, response) => response.end("ok"));
  await outcome;

  expect(service.logger.entries).toEqual([
    {
      level: "warn",
      message: "Waking functions service",
      fields: { url: `${service.functionsUrl}/get-view` },
    },
  ]);
});

test("a service that stays asleep gets a ping each 250 ms for 30 seconds", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  onTestFinished(() => {
    vi.useRealTimers();
  });
  const refused = new TypeError("fetch failed", {
    cause: { code: "ECONNREFUSED" },
  });
  let pings = 0;
  const routing = resolveApiRouting(
    (name) =>
      ({
        MEMEX_API_URL: ORIGIN,
        ALWAYS_ON_FUNCTIONS_ORIGIN: ORIGIN,
        SERVERLESS_FUNCTIONS_ORIGIN: "http://127.0.0.1:2",
      })[name],
  );
  const request = routing.clientFetch(async (input) => {
    if (String(input).endsWith("/ping")) pings += 1;
    throw refused;
  }, new MemoryLoggerService());
  const outcome = request(`${routing.serverlessFunctionsUrl}/get-view`).catch(
    (error: unknown) => error,
  );

  await vi.advanceTimersByTimeAsync(29_999);
  expect(pings).toBe(120);
  await vi.advanceTimersByTimeAsync(1);

  expect(await outcome).toBe(refused);
  expect(pings).toBe(120);
});
