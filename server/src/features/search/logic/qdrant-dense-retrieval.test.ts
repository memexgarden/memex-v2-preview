/**
 * Real Qdrant and PostgreSQL composition for chunk-only dense retrieval
 * (single-step page-1 queries and wide-pool grouped queries).
 */
import { Effect } from "effect";
import { expect, onTestFinished, test } from "vitest";
import { createTestBackend } from "../../core/tests/api";
import { createRecordedSearch } from "../utils/test-recorded-search";
import {
  getDirectRpcAuthContext,
  getSearchRouting,
} from "../utils/search-retrieval-access";
import { toPgVector } from "../utils/search-rpc-params";
import { testVector } from "../utils/test-qdrant-library";

type SearchRow = {
  payload?: { id?: string };
  vector_score?: number;
};

const resultIds = (rows: unknown): string[] =>
  (rows as SearchRow[]).flatMap((row) =>
    typeof row.payload?.id === "string" ? [row.payload.id] : [],
  );

test("resolves and ranks real documents from chunk-only dense candidates in both page-1 and wide pools", async () => {
  const backend = await createTestBackend();
  const world = await createRecordedSearch(backend);
  const [video, post, otherPost] = world.library;
  const deps = world.depsOf();
  const qdrant = deps.storage.searchQdrant;
  if (!qdrant) throw new Error("Test backend did not configure Qdrant");

  onTestFinished(async () => {
    for (const contentId of world.library) {
      await qdrant.deleteContentPoints(contentId);
    }
  });

  const { rows: chunks } = await backend.db.query<{
    id: string;
    content_entity_id: string;
  }>(
    `select id, content_entity_id
     from public.content_search_chunks
     where content_entity_id = any($1::uuid[])`,
    [world.library],
  );
  expect(chunks.length).toBeGreaterThanOrEqual(world.library.length);

  const vectorByEntity = new Map<string, number[]>([
    [video, testVector(1, 0, 0)],
    [post, testVector(0, 1, 0)],
    [otherPost, testVector(0, 0, 1)],
  ]);
  const missing = await Effect.runPromise(
    qdrant.updateDenseVectors(
      chunks.map((chunk) => ({
        id: chunk.id,
        dense: vectorByEntity.get(chunk.content_entity_id)!,
      })),
    ),
  );
  expect(missing).toEqual([]);

  const context = {
    apiUrl: getSearchRouting(deps).restUrl,
    ...getDirectRpcAuthContext(deps),
  };
  const retrieve = (
    embedding: number[],
    rankingConfig: Record<string, unknown>,
  ) =>
    deps.searchWorkflow.retrieve({
      params: {
        rpcName: "hybrid_search_v2",
        payload: {
          p_user_id: world.userId,
          p_query_embedding: toPgVector(embedding),
          p_limit: 5,
          p_relevance_threshold: 0.5,
          p_ranking_config: rankingConfig,
        },
      },
      context,
      configuration: {},
    });

  // Page-1 single-step dense search through qdrant_hybrid_search_v1.
  const hybridRows = (await retrieve(testVector(0, 1, 0), {
    internalCandidateLimit: 256,
  })) as SearchRow[];
  expect(resultIds(hybridRows)[0]).toBe(post);
  expect(hybridRows[0]?.vector_score).toBeGreaterThan(0.5);

  // Page-1 single-step dense search through qdrant_rerank_candidates_v1.
  const rankingRows = (await retrieve(testVector(0, 0, 1), {
    internalCandidateLimit: 256,
    internalOutputMode: "ranking",
  })) as SearchRow[];
  expect(resultIds(rankingRows)[0]).toBe(otherPost);
  expect(rankingRows[0]?.vector_score).toBeGreaterThan(0.5);

  // Wide-pool two-step grouped dense search through qdrant_rerank_candidates_v1.
  const wideRows = (await retrieve(testVector(1, 0, 0), {
    internalCandidateLimit: 1000,
    internalOutputMode: "ranking",
  })) as SearchRow[];
  expect(resultIds(wideRows)[0]).toBe(video);
  expect(wideRows[0]?.vector_score).toBeGreaterThan(0.5);
});
