import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import { afterEach, expect, it, onTestFinished, vi } from "vitest";
import { createMemexV1MigrationWorker } from "../../core/live/create-memex-v1-migration-worker";
import { describeRequest } from "../../core/tests/stop-point";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import {
  createTestMigration,
  stopTestMigrationWorker,
  TEST_RUN_ID,
} from "./test-migration-worker";

afterEach(async () => {
  await stopTestMigrationWorker();
  vi.unstubAllGlobals();
});

/** A social provider that takes requests and never answers. */
async function startSilentProvider() {
  const requested = Promise.withResolvers<void>();
  const closed = Promise.withResolvers<void>();
  const requests: string[] = [];
  const server = createServer((request, response) => {
    requests.push(request.url ?? "");
    response.on("close", () => closed.resolve());
    requested.resolve();
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  onTestFinished(() => {
    server.close();
    server.closeAllConnections();
  });
  const { port } = server.address() as AddressInfo;
  return { origin: `http://127.0.0.1:${port}`, requested, closed, requests };
}

it("closes the provider request of a sample that stops and tries no other page", async () => {
  const networkFetch = globalThis.fetch;
  const provider = await startSilentProvider();
  const { backend, workerOptions } = createTestMigration({
    status: "completed",
    stage: "completed",
  });
  vi.stubEnv("MEMEX_SOCIAL_PROVIDER_MODE", "memex");
  vi.stubEnv("MEMEX_SOCIAL_API_KEY", "test");
  vi.stubEnv("MEMEX_SOCIAL_API_URL", provider.origin);
  backend.transport = (input, init) =>
    describeRequest(input, init).includes(` ${provider.origin}`)
      ? networkFetch(input, init)
      : backend.fetch(input, init);
  for (const post of ["1", "2", "3"]) {
    const id = `linkedin-${post}`;
    const url = `https://www.linkedin.com/feed/update/urn:li:activity:700000000000000000${post}/`;
    backend.addDocument("personalContentMetadata", id, {
      canonicalUrl: url,
      title: id,
      createdWhen: 1_700_000_000_000,
    });
    backend.addDocument("personalContentLocator", `locator-${id}`, {
      personalContentMetadata: id,
      location: url,
      primary: true,
      locationType: "remote",
      locationScheme: "normalized-url-v1",
    });
  }
  const worker = createMemexV1MigrationWorker(workerOptions);

  const caller = new AbortController();
  const sample = runBoundaryEffect(
    worker.runRepresentativeContentSample(TEST_RUN_ID),
    caller,
  );
  await Promise.race([provider.requested.promise, sample]);
  caller.abort();

  await expect(sample).rejects.toThrow("Request cancelled");
  await Promise.race([
    provider.closed.promise,
    delay(4_000).then(() => expect.fail("The request is still open")),
  ]);
  // A later candidate would send its request at once.
  await delay(200);
  expect(provider.requests).toHaveLength(1);
});
