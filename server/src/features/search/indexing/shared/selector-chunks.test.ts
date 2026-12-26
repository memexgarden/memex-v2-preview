/** The search chunk of a highlight, when the write of a new one fails. */
import { loadFacebookTomBilyeuPostFixture } from "@app/common/features/testing/utils/facebook-fixtures";
import { afterAll, beforeAll, expect, it } from "vitest";
import { pointBackendCodeAtNamespace } from "../../../auto-tagging/testing/test-ai-prompt-rules";
import { setupDatabaseDeps } from "../../../core/live/setup-deps";
import { createTestBackend, type TestBackend } from "../../../core/tests/api";
import { failRequests } from "../../../core/tests/failing-request";
import { createTestBackendServices } from "../../../core/tests/test-services";
import { runBoundaryEffect } from "../../../core/utils/boundary-effect";
import type { QdrantFilter } from "../../types";
import { QDRANT_DENSE_VECTOR } from "../../utils/qdrant-search-types";
import { testVector } from "../../utils/test-qdrant-library";
import { persistManualSelectorSearchChunk } from "./selector-chunks";

/** Two paragraphs of a recorded post, as the highlighted texts. */
const [OLD_TEXT, NEW_TEXT] =
  loadFacebookTomBilyeuPostFixture().expected.text.split("\n\n") as [
    string,
    string,
  ];

let backend: TestBackend;

beforeAll(async () => {
  backend = await createTestBackend();
  pointBackendCodeAtNamespace(backend);
});

afterAll(() => backend.close());

it("keeps the old chunk of a highlight until the new one is stored", async () => {
  const user = await backend.createUser({ initialize: false });
  const { rows } = await backend.db.query<{ id: string }>(
    `insert into public.content_entities (type, user_id, external_id, metadata)
     select type::public.content_entity_type, $1, gen_random_uuid(), '{}'
     from unnest(array['web', 'web', 'selector']) as type returning id`,
    [user.id],
  );
  const [firstPage, secondPage, selectorId] = rows.map(({ id }) => id) as [
    string,
    string,
    string,
  ];
  const createDeps = (fetchImpl?: typeof fetch) => ({
    ...setupDatabaseDeps({
      services: createTestBackendServices(),
      fetch: fetchImpl,
    }),
    userId: user.id,
    isServiceRequest: true,
    request: new Request(backend.stack.apiUrl),
    getApiUrl: () => backend.stack.apiUrl,
  });
  const persist = (pageId: string, text: string, fetchImpl?: typeof fetch) =>
    runBoundaryEffect(
      persistManualSelectorSearchChunk({
        deps: createDeps(fetchImpl),
        selectorId,
        contentRow: { target_id: pageId },
        selectorType: "text_quote",
        text,
      }),
    );
  const readChunks = async () => {
    const chunks = await backend.db.query(
      `select c.content_entity_id as page, c.text
       from public.content_search_chunks c
       join public.content_search_chunk_anchors a on a.search_chunk_id = c.id
       where a.selector_content_entity_id = $1`,
      [selectorId],
    );
    return chunks.rows;
  };

  const stored = await persist(firstPage, OLD_TEXT);
  const { searchChunkId } = stored!;
  const { search, searchQdrant } = createDeps().storage;
  await runBoundaryEffect(
    searchQdrant!.updateDenseVectors([
      { id: searchChunkId, dense: testVector(1) },
    ]),
  );
  const embedded = await search.writeMissingSearchChunkEmbedding({
    searchChunkId,
    contentEntityId: firstPage,
    embedding: "qdrant",
    modelVersion: "test",
    updatedAt: new Date().toISOString(),
    sourceText: OLD_TEXT,
  });
  expect(embedded).toBe(true);
  const isPoint = { has_id: [searchChunkId] };
  const countPoints = () =>
    runBoundaryEffect(searchQdrant!.countPoints({ must: [isPoint] }));
  const countVectors = () =>
    runBoundaryEffect(
      searchQdrant!.countPoints({
        must: [isPoint, { has_vector: QDRANT_DENSE_VECTOR }],
      } as QdrantFilter),
    );

  await expect(
    persist(
      firstPage,
      NEW_TEXT,
      failRequests(
        ({ url, method }) =>
          method === "POST" && url.includes("/content_search_chunks"),
      ),
    ),
  ).rejects.toMatchObject({ message: "The database is down" });
  expect(await readChunks()).toEqual([{ page: firstPage, text: OLD_TEXT }]);
  await persist(firstPage, OLD_TEXT);
  expect(await countVectors()).toBe(1);

  await persist(firstPage, NEW_TEXT);
  expect(await readChunks()).toEqual([{ page: firstPage, text: NEW_TEXT }]);
  expect(await countVectors()).toBe(0);
  expect(await countPoints()).toBe(1);

  await expect(
    persist(
      secondPage,
      NEW_TEXT,
      failRequests(({ url }) => url.includes("/rpc/qdrant_search_content")),
    ),
  ).rejects.toMatchObject({ message: "The database is down" });
  expect(await countPoints()).toBe(1);

  await persist(secondPage, NEW_TEXT);
  expect(await countPoints()).toBe(0);
  expect(await readChunks()).toEqual([{ page: secondPage, text: NEW_TEXT }]);
}, 30_000);
