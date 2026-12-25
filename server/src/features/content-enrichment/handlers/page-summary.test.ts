/**
 * Which step asks for the AI summary of a page, and that it asks once. The
 * save, the enrichment, the indexing, Storage and the database are real. The
 * doubles are the AI provider and the AI page check, because a request costs
 * credits, and the site of the page.
 */
import { randomUUID } from "node:crypto";
import { Effect } from "effect";
import { MemoryLoggerService } from "@app/common/features/core/services/memory-logger-service";
import { loadFacebookTomBilyeuPostFixture } from "@app/common/features/testing/utils/facebook-fixtures";
import { ProviderRuntimeService } from "@app/common/features/ai-runtime/services/provider-runtime-service";
import { FaviconDiscoveryService } from "@app/common/features/favicons/services/favicon-discovery-service";
import { afterAll, beforeAll, expect, it } from "vitest";
import { pointBackendCodeAtNamespace } from "../../auto-tagging/testing/test-ai-prompt-rules";
import { createWorkerFunctionDeps } from "../../background-workers/workers/dependencies";
import { setupDatabaseDeps } from "../../core/live/setup-deps";
import { createTestBackend, type TestBackend } from "../../core/tests/api";
import { ZERO_USAGE } from "../../core/tests/test-open-router-responses";
import { TestOpenRouterService } from "../../core/tests/test-open-router-service";
import { createTestBackendServices } from "../../core/tests/test-services";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import { saveContentEntity } from "../../page-interactions/logic/save-content-entity-logic";
import { indexContent } from "../../search/handlers/index-content";
import { enrichContent } from "./enrich-content";

let backend: TestBackend;

beforeAll(async () => {
  backend = await createTestBackend();
  pointBackendCodeAtNamespace(backend);
  // The lock on a running save. Without it the recovery can run the save again.
  process.env.MEMEX_DIRECT_DATABASE_URL = backend.stack.databaseUrl;
});

afterAll(() => backend.close());

const [TITLE, ...PARAGRAPHS] =
  loadFacebookTomBilyeuPostFixture().expected.text.split("\n\n");
const DESCRIPTION = PARAGRAPHS[0]!;
const BODY_TEXT = PARAGRAPHS[1]!;
const HTML = `<html><body><p>${BODY_TEXT}</p></body></html>`;
const SUMMARY = "A summary";

/** No own AI connection, so a summary goes to the provider of Memex. */
class NoConnections extends ProviderRuntimeService {
  constructor() {
    super({});
  }
  async listConnectionsForUser() {
    return [];
  }
}

async function setup(answer: () => Promise<void> = async () => undefined) {
  const user = await backend.createUser();
  // The library save has a price.
  const granted = await backend.serviceClient.rpc(
    "memex_patch_user_entitlements",
    {
      p_user_id: user.id,
      p_set_usage_balance_payg_micros: 10_000_000,
      p_set_usage_balance_subscription_micros: 0,
    },
  );
  expect(granted.error).toBeNull();
  const openRouter = new TestOpenRouterService();
  const requests: string[] = [];
  openRouter.setMockResponse("chat", async ({ messages }) => {
    requests.push(String(messages.at(-1)?.content));
    await answer();
    return { content: SUMMARY, usage: ZERO_USAGE };
  });
  const reports: (string | undefined)[] = [];
  const testServices = createTestBackendServices();
  const services = {
    ...testServices,
    pageInteractions: Object.assign(
      Object.create(testServices.pageInteractions) as object,
      {
        fetchPublicUrlResponse: () =>
          Effect.sync(() => ({
            response: new Response(HTML, {
              headers: { "content-type": "text/html; charset=utf-8" },
            }),
            bytes: new TextEncoder().encode(HTML),
          })),
        fetchFeedCandidate: () => Effect.fail(new Error("No feed")),
      },
    ),
    typeSafe: {
      hasApiKey: () => true,
      evaluate: () =>
        Effect.succeed({
          model: "test",
          answers: { content: { type: "choice", choice: "usable" } },
          usage: { input_tokens: 0, output_tokens: 0 },
        }),
    },
    openRouter,
    providerRuntime: new NoConnections(),
    logger: new MemoryLoggerService(),
    faviconDiscovery: new FaviconDiscoveryService({
      fetchFn: async () => new Response(null, { status: 404 }),
    }),
    backendSentry: {
      captureException: (_error: unknown, options: { context?: string }) => {
        reports.push(options.context);
      },
    },
  } as unknown as ReturnType<typeof createTestBackendServices>;
  const { db } = setupDatabaseDeps({ services });
  const backgroundWork: Promise<unknown>[] = [];
  // The functions that a handler calls get these same deps, so the tracker must
  // be on them and not on a copy.
  const createDeps = (userId: string | null) =>
    Object.assign(
      createWorkerFunctionDeps({
        db,
        services,
        requestUrl: backend.stack.apiUrl,
        userId,
      }),
      {
        backgroundTaskTracker: {
          track: ({ promise }: { promise: Promise<unknown> }) => {
            backgroundWork.push(promise.catch(() => undefined));
          },
        },
      },
    );
  const deps = createDeps(user.id);
  return {
    deps,
    depsWithoutUser: createDeps(null),
    requests,
    reports,
    /** A page of the person that is stored, but not enriched or indexed. */
    async storePage(type: string, metadata: object = { html: HTML }) {
      const id = randomUUID();
      const stored = await deps.storage.contentBodies.offloadMetadataBodies(
        id,
        {
          url: `https://${id}.example.com/story`,
          title: TITLE,
          description: DESCRIPTION,
          ...metadata,
        },
      );
      await backend.db.query(
        `insert into public.content_entities (id, type, user_id, external_id, metadata)
         values ($1, $2, $3, $4, $5)`,
        [id, type, user.id, id, stored],
      );
      return id;
    },
    async finishBackgroundWork() {
      while (backgroundWork.length > 0) await backgroundWork.shift();
    },
    async readPage(id: string) {
      const { rows } = await backend.db.query<{
        summary: string | null;
        passages: number;
      }>(
        `select metadata->>'summary' as summary,
                (select count(*)::int from public.content_search_chunks c
                  where c.content_entity_id = e.id) as passages
           from public.content_entities e where id = $1`,
        [id],
      );
      return { ...rows[0]!, isSearchable: rows[0]!.passages > 0 };
    },
  };
}

it.each(["web", "substack"] as const)(
  "saves and indexes a %s page while its only summary is made",
  async (type) => {
    const asked = Promise.withResolvers<void>();
    const answer = Promise.withResolvers<void>();
    const page = await setup(() => {
      asked.resolve();
      return answer.promise;
    });

    const { entity } = await saveContentEntity(
      {
        data: {
          type,
          url: `https://${randomUUID()}.example.com/story`,
          title: TITLE,
          description: DESCRIPTION,
          html: HTML,
          private: true,
        },
        waitForIndexing: true,
      } as Parameters<typeof saveContentEntity>[0],
      page.deps,
    );
    await asked.promise;

    expect(await page.readPage(entity.id)).toMatchObject({
      isSearchable: true,
      summary: null,
    });
    answer.resolve();
    await page.finishBackgroundWork();

    expect(await page.readPage(entity.id)).toMatchObject({ summary: SUMMARY });
    expect(page.requests).toHaveLength(1);
    for (const text of [TITLE, DESCRIPTION, BODY_TEXT]) {
      expect(page.requests[0]).toContain(text);
    }
  },
  60_000,
);

it("summarizes the title and the description of a page without text in its body", async () => {
  const page = await setup();
  const id = await page.storePage("web", {
    html: '<html><body><div id="root"></div></body></html>',
  });

  await runBoundaryEffect(
    enrichContent(
      { entity_id: id, type: "web", waitForIndexing: true },
      page.deps,
    ),
  );
  await page.finishBackgroundWork();

  expect(page.requests).toEqual([`${TITLE}\n\n${DESCRIPTION}`]);
  expect(await page.readPage(id)).toMatchObject({ summary: SUMMARY });
}, 60_000);

it("reports a failed summary, keeps the page searchable, and the next indexing makes the summary", async () => {
  let isDown = true;
  const page = await setup(async () => {
    if (isDown) throw new Error("The provider dropped the connection");
  });
  const id = await page.storePage("web");

  await runBoundaryEffect(
    enrichContent(
      { entity_id: id, type: "web", waitForIndexing: true },
      page.deps,
    ),
  );
  await page.finishBackgroundWork();

  expect(page.requests).toHaveLength(1);
  expect(page.reports).toContain("async-enrichment:web:generate-summary");
  expect(await page.readPage(id)).toMatchObject({
    isSearchable: true,
    summary: null,
  });

  isDown = false;
  await indexContent({ content_entity_id: id, force: true }, page.deps);
  expect(await page.readPage(id)).toMatchObject({ summary: SUMMARY });
}, 60_000);

it.each(["web", "substack", "chatgpt", "claude"])(
  "makes the summary of a %s page that is indexed without enrichment, beside its passages",
  async (type) => {
    const answer = Promise.withResolvers<void>();
    const page = await setup(() => answer.promise);
    const id = await page.storePage(type);

    const indexing = indexContent(
      { content_entity_id: id, force: true },
      page.deps,
    );
    await expect
      .poll(async () => (await page.readPage(id)).isSearchable, {
        timeout: 20_000,
      })
      .toBe(true);
    expect((await page.readPage(id)).summary).toBeNull();
    answer.resolve();
    await indexing;

    // The tagging after a resumed run reads the summary, so it is stored now.
    expect(await page.readPage(id)).toMatchObject({ summary: SUMMARY });
    await indexContent({ content_entity_id: id, force: true }, page.deps);
    expect(page.requests).toHaveLength(1);
  },
  60_000,
);

it("asks once for a chat page, and once for the owner of a page when the enrichment has no user", async () => {
  const page = await setup();
  const chatId = await page.storePage("chatgpt");
  const pageId = await page.storePage("web");

  await runBoundaryEffect(
    enrichContent(
      { entity_id: chatId, type: "chatgpt", waitForIndexing: true },
      page.deps,
    ),
  );
  await runBoundaryEffect(
    enrichContent(
      { entity_id: pageId, type: "web", waitForIndexing: true },
      page.depsWithoutUser,
    ),
  );
  await page.finishBackgroundWork();

  expect(page.requests).toHaveLength(2);
  expect(await page.readPage(chatId)).toMatchObject({ summary: SUMMARY });
  expect(await page.readPage(pageId)).toMatchObject({ summary: SUMMARY });
}, 60_000);
