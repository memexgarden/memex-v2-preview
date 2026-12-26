import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { expect, it, onTestFinished } from "vitest";
import {
  detectContentType,
  getContentIdForUrl,
} from "@app/common/features/core/utils/content/content-entity-utils";
import {
  mapPublicWebContentIdDeterministic,
  mapUserOwnedContentIdDeterministic,
} from "@app/common/features/core/utils/content/content-id-policy";
import { MemoryLoggerService } from "@app/common/features/core/services/memory-logger-service";
import { withMemexApiRequests } from "@app/common/features/core/utils/instance/api-client-fetch";
import { pointBackendCodeAtNamespace } from "../../auto-tagging/testing/test-ai-prompt-rules";
import { ContentBodyStorage } from "../../content-bodies/storage/content-body-storage";
import { openObjectStorage } from "../../core/live/object-storage";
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

const { title, html } = (
  JSON.parse(
    readFileSync(
      path.resolve(
        __dirname,
        "../../../../../testing/e2e/captures/web-pages-two-domains.json",
      ),
      "utf8",
    ),
  ) as { pages: { title: string; html: string }[] }
).pages[0]!;

async function setupAgent() {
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
  return { backend, user, find };
}

it("finds only the saved profile of the URL's platform", async () => {
  const { backend, user, find } = await setupAgent();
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

it("finds the user's own copy of a web page before a newer shared copy", async () => {
  const { backend, user: reader, find } = await setupAgent();
  const stranger = await backend.createUser();
  const contentBodies = new ContentBodyStorage(
    openObjectStorage({
      publicOrigin: backend.stack.baseUrl,
      serviceKey: backend.stack.serviceRoleKey,
      fetch: withMemexApiRequests(fetch, [backend.stack.baseUrl]),
    }),
  );
  // A new address keeps the shared row out of other tests.
  const url = `https://example.com/${randomUUID()}`;
  const externalId = getContentIdForUrl(url);
  const add = async (id: string, ownerId: string | null, savedAt: string) => {
    const metadata = await contentBodies.offloadMetadataBodies(id, {
      url,
      title,
      html,
    });
    const htmlRef = (metadata as { html_ref?: { path: string } }).html_ref;
    await backend.db.query(
      `insert into public.content_entities (id, type, external_id, user_id, metadata)
       values ($1, 'web', $2, $3, $4)`,
      [id, externalId, ownerId, metadata],
    );
    onTestFinished(async () => {
      if (htmlRef) {
        await contentBodies.removeBodies([htmlRef.path]);
      }
      await backend.db.query(
        "delete from public.content_entities where id = $1",
        [id],
      );
    });
    await backend.db.query(
      `insert into public.user_content_entities (user_id, content_id, created_at)
       values ($1, $2, $3)`,
      [reader.id, id, savedAt],
    );
    return id;
  };
  await add(randomUUID(), stranger.id, "2026-01-03");
  expect(await find(url)).toMatchObject({ found: false, sources: [] });

  const shared = await add(
    await mapPublicWebContentIdDeterministic({ externalId }),
    null,
    "2026-01-02",
  );
  expect(await find(url)).toMatchObject({
    found: true,
    sources: [{ contentEntityId: shared }],
  });

  const own = await add(
    await mapUserOwnedContentIdDeterministic({
      userId: reader.id,
      type: "web",
      externalId,
    }),
    reader.id,
    "2026-01-01",
  );
  expect(await find(url)).toMatchObject({
    found: true,
    sources: [{ contentEntityId: own }],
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
