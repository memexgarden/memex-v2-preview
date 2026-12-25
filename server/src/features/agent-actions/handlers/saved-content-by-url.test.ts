import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { expect, it, onTestFinished } from "vitest";
import { MemoryLoggerService } from "@app/common/features/core/services/memory-logger-service";
import { createTestBackend } from "../../core/tests/api";
import { generateTestApiKey } from "../../core/tests/test-app-paths";
import { startTestFunctionRuntime } from "../../core/tests/test-function-runtime";

it("finds only the saved profile of the URL's platform", async () => {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close());
  const user = await backend.createUser();
  const apiKey = await generateTestApiKey(user);
  const runtime = await startTestFunctionRuntime(backend.stack, {
    logger: new MemoryLoggerService(),
  });
  onTestFinished(() => runtime.close());
  const client = new Client({ name: "memex-test", version: "1.0.0" });
  await client.connect(
    new StreamableHTTPClientTransport(
      new URL(`${runtime.functionsUrl}/mcp-server`),
      { requestInit: { headers: { "x-api-key": apiKey } } },
    ),
  );
  onTestFinished(() => client.close());

  const name = `t${Date.now().toString(36)}`;
  const saveProfile = async (type: string, url: string, savedAt: string) => {
    const { rows } = await backend.db.query<{ id: string }>(
      `insert into public.content_entities (type, external_id, metadata)
       values ($1, $2, $3) returning id`,
      [type, name, { url, author_name: name, author_handle: name }],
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
  const find = async (url: string) => {
    const { structuredContent } = await client.callTool({
      name: "read",
      arguments: { path: "library.get_saved_content_by_url", input: { url } },
    });
    return structuredContent;
  };
  const xUrl = `https://x.com/${name}`;
  const instagramUrl = `https://www.instagram.com/${name}/`;

  const instagram = await saveProfile(
    "instagramProfile",
    instagramUrl,
    "2026-01-02",
  );
  expect(await find(xUrl)).toMatchObject({ found: false, sources: [] });

  const x = await saveProfile("twitterProfile", xUrl, "2026-01-01");
  expect(await find(xUrl)).toMatchObject({
    found: true,
    sources: [{ contentEntityId: x }],
  });
  expect(await find(instagramUrl)).toMatchObject({
    found: true,
    sources: [{ contentEntityId: instagram }],
  });
}, 60_000);
