import { expect, it, onTestFinished } from "vitest";
import type { GetContentOutput } from "@app/common/features/content-api/types";
import { MemoryLoggerService } from "@app/common/features/core/services/memory-logger-service";
import { createTestBackend } from "../../core/tests/api";
import { generateTestApiKey } from "../../core/tests/test-app-paths";
import { startTestFunctionRuntime } from "../../core/tests/test-function-runtime";

it("returns the profile of the saved URL when another platform has the same name", async () => {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close());
  const user = await backend.createUser();
  const apiKey = await generateTestApiKey(user);
  const runtime = await startTestFunctionRuntime(backend.stack, {
    logger: new MemoryLoggerService(),
  });
  onTestFinished(() => runtime.close());

  // A name of this run, because the test database keeps shared profiles.
  const name = `t${Date.now().toString(36)}`;
  const addProfile = async (type: string, url: string, savedAt: string) => {
    const { rows } = await backend.db.query<{ id: string }>(
      `insert into public.content_entities (type, external_id, metadata)
       values ($1, $2, $3) returning id`,
      [
        type,
        name,
        {
          url,
          author_id: "12",
          author_name: name,
          author_handle: name,
          description: `The ${type} of ${name}`,
          // Complete, but with no address that the save would fetch.
          media: [{ type: "banner", description: "A bird" }],
        },
      ],
    );
    const [{ id }] = rows;
    onTestFinished(async () => {
      await backend.db.query(
        "delete from public.content_entities where id = $1",
        [id],
      );
    });
    await backend.db.query(
      `insert into public.user_content_entities (user_id, content_id, created_at)
       values ($1, $2, $3)`,
      [user.id, id, savedAt],
    );
    return id;
  };
  const url = `https://x.com/${name}`;
  const xProfile = await addProfile("twitterProfile", url, "2026-01-01");
  await addProfile(
    "instagramProfile",
    `https://www.instagram.com/${name}/`,
    "2026-01-02",
  );

  const response = await fetch(`${runtime.functionsUrl}/get-content`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-api-key": apiKey },
    body: JSON.stringify({ url, mode: "save" }),
  });
  const body = (await response.json()) as GetContentOutput;
  await runtime.waitForBackgroundTasks();

  expect(response.status, JSON.stringify(body)).toBe(200);
  expect(body).toMatchObject({
    contentEntityId: xProfile,
    sources: [{ contentEntityId: xProfile, url }],
  });
});
