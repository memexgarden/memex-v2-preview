/**
 * A note is indexed without an AI summary, and other content still gets one.
 * The save, the indexing, Storage and the database are real. The only doubles
 * are the AI providers, because each request to them costs credits.
 */
import { randomUUID } from "node:crypto";
import { loadFacebookTomBilyeuPostFixture } from "@app/common/features/testing/utils/facebook-fixtures";
import { ProviderRuntimeService } from "@app/common/features/ai-runtime/services/provider-runtime-service";
import { afterAll, beforeAll, expect, it } from "vitest";
import { pointBackendCodeAtNamespace } from "../../auto-tagging/testing/test-ai-prompt-rules";
import { createWorkerFunctionDeps } from "../../background-workers/workers/dependencies";
import { setupDatabaseDeps } from "../../core/live/setup-deps";
import { createTestBackend, type TestBackend } from "../../core/tests/api";
import { TestOpenRouterService } from "../../core/tests/test-open-router-service";
import { createTestBackendServices } from "../../core/tests/test-services";
import { saveContentEntity } from "../../page-interactions/logic/save-content-entity-logic";
import { indexContent } from "./index-content";

let backend: TestBackend;

beforeAll(async () => {
  backend = await createTestBackend();
  pointBackendCodeAtNamespace(backend);
});

afterAll(() => backend.close());

const [FIRST_TEXT, EDITED_TEXT] =
  loadFacebookTomBilyeuPostFixture().expected.text.split("\n\n");
const SUMMARY = "A summary";

/** An AI connection of the person that fails each request. */
class FailingConnectedProvider extends ProviderRuntimeService {
  requestCount = 0;

  constructor(private readonly provider?: "codex") {
    super({});
  }

  async listConnectionsForUser() {
    return (
      this.provider ? [{ provider: this.provider, status: "connected" }] : []
    ) as Awaited<ReturnType<ProviderRuntimeService["listConnectionsForUser"]>>;
  }

  async executeTaskForUser(): Promise<never> {
    this.requestCount += 1;
    throw new Error("The provider dropped the connection");
  }
}

async function setup(provider?: "codex") {
  const user = await backend.createUser();
  const openRouter = new TestOpenRouterService({
    chatResponse: { content: SUMMARY },
  });
  const providerRuntime = new FailingConnectedProvider(provider);
  const services = {
    ...createTestBackendServices(),
    openRouter,
    providerRuntime,
  };
  const { db } = setupDatabaseDeps({ services });
  const deps = createWorkerFunctionDeps({
    db,
    services,
    requestUrl: backend.stack.apiUrl,
    userId: user.id,
  });
  return {
    user,
    deps,
    countSummaryRequests: () =>
      openRouter.chatCalls.length + providerRuntime.requestCount,
    async readSummary(id: string) {
      const { rows } = await backend.db.query<{ summary: string | null }>(
        "select metadata->>'summary' as summary from public.content_entities where id = $1",
        [id],
      );
      return rows[0]!.summary;
    },
  };
}

it.each([
  ["without an own AI connection", undefined],
  ["with a failing AI connection", "codex" as const],
])(
  "indexes a new, edited and re-indexed note without a summary, %s",
  async (_case, provider) => {
    const { user, deps, countSummaryRequests, readSummary } =
      await setup(provider);
    const id = randomUUID();
    const save = (text: string) =>
      saveContentEntity(
        {
          data: {
            id,
            type: "annotation",
            text,
            content: {
              type: "doc",
              content: [
                { type: "paragraph", content: [{ type: "text", text }] },
              ],
            },
          },
          waitForIndexing: true,
        } as Parameters<typeof saveContentEntity>[0],
        deps,
      );
    const readPassages = async () => {
      const { rows } = await backend.db.query<{ text: string }>(
        `select public.chunk_text(c) as text from public.content_search_chunks c
         where c.content_entity_id = $1`,
        [id],
      );
      return rows.map(({ text }) => text);
    };

    await save(FIRST_TEXT);
    expect(await readPassages()).toEqual([expect.stringContaining(FIRST_TEXT)]);
    await save(EDITED_TEXT);
    expect(await readPassages()).toEqual([
      expect.stringContaining(EDITED_TEXT),
    ]);
    await indexContent({ content_entity_id: id, force: true }, deps);
    expect(await readPassages()).toEqual([
      expect.stringContaining(EDITED_TEXT),
    ]);

    expect(countSummaryRequests()).toBe(0);
    expect(await readSummary(id)).toBeNull();
    const { rows: requests } = await backend.db.query(
      `select distinct overall_status, indexing_status,
              result_payload->'aiConnectionUnavailable' as unavailable
         from public.content_processing_requests where user_id = $1`,
      [user.id],
    );
    expect(requests).toEqual([
      {
        overall_status: "completed",
        indexing_status: "completed",
        unavailable: null,
      },
    ]);
  },
  60_000,
);

it("still asks once for the summary of a web page", async () => {
  const { user, deps, countSummaryRequests, readSummary } = await setup();
  const id = randomUUID();
  await backend.db.query(
    `insert into public.content_entities (id, type, user_id, external_id, metadata)
     values ($1, 'web', $2, $3, $4)`,
    [id, user.id, id, { title: FIRST_TEXT, description: EDITED_TEXT }],
  );

  await indexContent({ content_entity_id: id, force: true }, deps);
  await indexContent({ content_entity_id: id, force: true }, deps);

  expect(countSummaryRequests()).toBe(1);
  expect(await readSummary(id)).toBe(SUMMARY);
}, 60_000);
