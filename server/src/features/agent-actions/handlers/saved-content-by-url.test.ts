import { randomUUID } from "node:crypto";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { expect, it, onTestFinished } from "vitest";
import {
  detectContentType,
  getContentIdForUrl,
} from "@app/common/features/core/utils/content/content-entity-utils";
import { MemoryLoggerService } from "@app/common/features/core/services/memory-logger-service";
import { pointBackendCodeAtNamespace } from "../../auto-tagging/testing/test-ai-prompt-rules";
import { setupDatabaseDeps } from "../../core/live/setup-deps";
import { createTestBackend } from "../../core/tests/api";
import { failRequests } from "../../core/tests/failing-request";
import { generateTestApiKey } from "../../core/tests/test-app-paths";
import { startTestFunctionRuntime } from "../../core/tests/test-function-runtime";
import { createTestBackendServices } from "../../core/tests/test-services";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import {
  addNasaProfile,
  nasaProfiles,
} from "../../twitter/testing/nasa-profiles";
import { AgentActionsLogic } from "../logic/agent-actions-logic";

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

  const find = async (url: string) => {
    const { structuredContent } = await client.callTool({
      name: "read",
      arguments: { path: "library.get_saved_content_by_url", input: { url } },
    });
    return structuredContent;
  };
  const { twitterProfile: x, instagramProfile: instagram } = nasaProfiles;

  await addNasaProfile({
    backend,
    user,
    type: "instagramProfile",
    savedAt: "2026-01-02",
  });
  expect(await find(x.metadata.url)).toMatchObject({
    found: false,
    sources: [],
  });

  await addNasaProfile({
    backend,
    user,
    type: "twitterProfile",
    savedAt: "2026-01-01",
  });
  expect(await find(x.metadata.url)).toMatchObject({
    found: true,
    sources: [{ contentEntityId: x.id }],
  });
  expect(await find(instagram.metadata.url)).toMatchObject({
    found: true,
    sources: [{ contentEntityId: instagram.id }],
  });
}, 60_000);

it.each([
  "https://simple.wikipedia.org/wiki/Crumpet",
  "https://arxiv.org/pdf/2406.00693v2.pdf",
])(
  "fails when the library cannot be read for %s",
  async (url) => {
    const backend = await createTestBackend();
    onTestFinished(() => backend.close());
    pointBackendCodeAtNamespace(backend);
    const user = await backend.createUser();
    const deps = {
      ...setupDatabaseDeps({
        services: createTestBackendServices(),
        fetch: failRequests(({ url }) =>
          url.includes("/user_content_entities"),
        ),
      }),
      request: new Request(backend.stack.apiUrl, { method: "POST" }),
      getApiUrl: () => backend.stack.apiUrl,
      userId: user.id,
    };
    // The page is known, so only the read of the library decides.
    const externalId = getContentIdForUrl(url);
    const id = randomUUID();
    await backend.db.query(
      `insert into public.content_entities (id, type, external_id, user_id)
     values ($1, $2, $3, $4)`,
      [id, detectContentType(url), externalId, user.id],
    );
    onTestFinished(async () => {
      await backend.db.query(
        "delete from public.content_entities where id = $1",
        [id],
      );
    });

    await expect(
      runBoundaryEffect(
        new AgentActionsLogic(deps).execute({
          actionId: "library.get_saved_content_by_url",
          input: { url },
        }),
      ),
    ).rejects.toMatchObject({ message: "The database is down" });
  },
  60_000,
);
