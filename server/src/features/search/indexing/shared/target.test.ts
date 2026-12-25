import { expect, it, onTestFinished } from "vitest";
import { pointBackendCodeAtNamespace } from "../../../auto-tagging/testing/test-ai-prompt-rules";
import { setupDatabaseDeps } from "../../../core/live/setup-deps";
import { createTestBackend } from "../../../core/tests/api";
import { createTestBackendServices } from "../../../core/tests/test-services";
import { runBoundaryEffect } from "../../../core/utils/boundary-effect";
import { fetchIndexingRow } from "./target";

it("a stop ends the wait for content that is not there yet", async () => {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close());
  pointBackendCodeAtNamespace(backend);
  const controller = new AbortController();
  let reads = 0;
  const deps = setupDatabaseDeps({
    services: createTestBackendServices(),
    fetch: async (input, init) => {
      const response = await fetch(input, init);
      reads += 1;
      // The answer reaches the caller first, so the stop comes in the pause.
      setTimeout(() => controller.abort(), 200);
      return response;
    },
  });

  await expect(
    runBoundaryEffect(fetchIndexingRow(deps, crypto.randomUUID()), {
      signal: controller.signal,
    }),
  ).rejects.toThrow("Request cancelled");
  // Without the stop, the second read starts after 1 second.
  await new Promise((resolve) => setTimeout(resolve, 1_200));
  expect(reads).toBe(1);
});
