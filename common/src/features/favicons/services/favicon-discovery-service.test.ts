// @vitest-environment node
import { once } from "node:events";
import { createServer, type RequestListener } from "node:http";
import type { AddressInfo } from "node:net";
import { setTimeout as wait } from "node:timers/promises";
import { Effect, Fiber } from "effect";
import { expect, it, onTestFinished } from "vitest";
import { FaviconDiscoveryService } from "./favicon-discovery-service";

/** A local site, and the service that asks it. */
async function startSite(answer: RequestListener) {
  const server = createServer(answer);
  onTestFinished(() => {
    server.close();
    server.closeAllConnections();
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}/`,
    service: new FaviconDiscoveryService({ fetchFn: fetch }),
  };
}

it("ends a request to DuckDuckGo that gets no answer", async () => {
  const closed = Promise.withResolvers<void>();
  const site = await startSite((_request, response) => {
    response.on("close", () => closed.resolve());
  });

  await expect(
    Effect.runPromise(site.service.fetchDuckDuckGoIconUrl(site.url)),
  ).rejects.toMatchObject({ name: "TimeoutError" });
  await closed.promise;
});

it("stops the wait before the second request with its caller", async () => {
  let requests = 0;
  const refused = Promise.withResolvers<void>();
  const site = await startSite((request) => {
    requests += 1;
    request.socket.on("close", () => refused.resolve());
    request.socket.destroy();
  });

  const lookup = Effect.runFork(site.service.fetchPageHtml(site.url));
  await refused.promise;
  // The service now waits one second before it asks again.
  await wait(100);
  const stoppedAt = performance.now();
  await Effect.runPromise(Fiber.interrupt(lookup));

  expect(performance.now() - stoppedAt).toBeLessThan(500);
  await wait(1_200);
  expect(requests).toBe(1);
});

it("asks a second time after a failure and gives the answer", async () => {
  let requests = 0;
  const site = await startSite((request, response) => {
    requests += 1;
    if (requests === 1) request.socket.destroy();
    else response.end("<html></html>");
  });

  expect(await Effect.runPromise(site.service.fetchPageHtml(site.url))).toBe(
    "<html></html>",
  );
  expect(requests).toBe(2);
});
