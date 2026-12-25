import { expect, it, onTestFinished } from "vitest";
import type { GetContentOutput } from "@app/common/features/content-api/types";
import { MemoryLoggerService } from "@app/common/features/core/services/memory-logger-service";
import { createTestBackend } from "../../core/tests/api";
import { generateTestApiKey } from "../../core/tests/test-app-paths";
import { startTestFunctionRuntime } from "../../core/tests/test-function-runtime";
import {
  addNasaProfile,
  nasaProfiles,
} from "../../twitter/testing/nasa-profiles";

it("returns the profile of the saved URL when another platform has the same name", async () => {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close());
  const user = await backend.createUser();
  const apiKey = await generateTestApiKey(user);
  const runtime = await startTestFunctionRuntime(backend.stack, {
    logger: new MemoryLoggerService(),
  });
  onTestFinished(() => runtime.close());

  const { twitterProfile } = nasaProfiles;
  const { url } = twitterProfile.metadata;
  await addNasaProfile({
    backend,
    user,
    type: "twitterProfile",
    savedAt: "2026-01-01",
  });
  await addNasaProfile({
    backend,
    user,
    type: "instagramProfile",
    savedAt: "2026-01-02",
  });

  const response = await fetch(`${runtime.functionsUrl}/get-content`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-api-key": apiKey },
    body: JSON.stringify({ url, mode: "save" }),
  });
  const body = (await response.json()) as GetContentOutput;
  await runtime.waitForBackgroundTasks();

  expect(response.status, JSON.stringify(body)).toBe(200);
  expect(body).toMatchObject({
    contentEntityId: twitterProfile.id,
    sources: [{ contentEntityId: twitterProfile.id, url }],
  });
});
