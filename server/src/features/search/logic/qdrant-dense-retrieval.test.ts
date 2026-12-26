/**
 * Real Qdrant and PostgreSQL composition for chunk-only dense retrieval
 * (single-step page-1 queries, wide-pool grouped queries, and strict AND
 * named-entity checks for anchor-discovered chunks), backed by captured
 * OpenRouter embeddings from the recorded Iran-vs-Biotech fixture bundle.
 */
import { readFile } from "node:fs/promises";
import { Effect } from "effect";
import { expect, onTestFinished, test } from "vitest";
import { pointBackendCodeAtNamespace } from "../../auto-tagging/testing/test-ai-prompt-rules";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { setupDatabaseDeps } from "../../core/live/setup-deps";
import { createTestBackend } from "../../core/tests/api";
import { createTestBackendServices } from "../../core/tests/test-services";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import {
  buildGenericSelectorChunkSpecs,
  persistSelectorChunks,
} from "../indexing/shared/selector-chunks";
import {
  getDirectRpcAuthContext,
  getSearchRouting,
} from "../utils/search-retrieval-access";
import { toPgVector } from "../utils/search-rpc-params";

const CAPTURED_DOCUMENTS = [
  {
    key: "iranBriefing",
    title: "Iran conflict briefing",
    body: "Iran conflict notes covering missile exchanges, sanctions pressure, and diplomacy signals.",
    note: "Regional escalation watchpoints matter for a tweet draft.",
  },
  {
    key: "iranDiplomacy",
    title: "Iran diplomacy and regional escalation",
    body: "Iran analysis on oil risk, regional escalation, and diplomatic fallout for a tweet thread.",
    note: "Sanctions and missile exchanges remain central.",
  },
  {
    key: "biotechCrispr",
    title: "Biotech CRISPR funding watch",
    body: "Biotech founders discuss CRISPR funding, platform risk, and tweet-length summaries for investors.",
    note: "Drug discovery execution remains the focus.",
  },
  {
    key: "biotechPlatform",
    title: "Biotech platform diligence",
    body: "Biotech investors discuss venture funding, platform diligence, and tweet drafts for startup updates.",
    note: "CRISPR tooling and drug discovery dominate the notes.",
  },
] as const;

type DocumentKey = (typeof CAPTURED_DOCUMENTS)[number]["key"];

type SearchRow = {
  payload?: {
    id?: string;
    namedEntityEvidence?: Array<{
      namedEntityId?: string;
      chunkId?: string;
      association?: string;
    }>;
  };
  vector_score?: number;
};

const resultIds = (rows: unknown): string[] =>
  (rows as SearchRow[]).flatMap((row) =>
    typeof row.payload?.id === "string" ? [row.payload.id] : [],
  );

async function setupCapturedLibrary() {
  const backend = await createTestBackend();
  pointBackendCodeAtNamespace(backend);
  const user = await backend.createUser();
  const bundle = JSON.parse(
    await readFile(
      new URL(
        "../../../../functions/_shared/test-fixtures/bundles/ai-chat-everything-memex-iran-vs-biotech.json",
        import.meta.url,
      ),
      "utf8",
    ),
  ) as { embeddings: Array<{ input: string; vector: number[] }> };
  const vectorByInput = new Map(
    bundle.embeddings.map((record) => [record.input, record.vector]),
  );
  const capturedVector = (input: string): number[] => {
    const vector = vectorByInput.get(input);
    if (!vector) throw new Error(`Missing captured embedding for: ${input}`);
    return vector;
  };

  const deps: FunctionHandlerDeps = {
    ...setupDatabaseDeps({ services: createTestBackendServices() }),
    userId: user.id,
    request: new Request(backend.stack.apiUrl),
    getApiUrl: () => backend.stack.apiUrl,
  };
  const qdrant = deps.storage.searchQdrant;
  if (!qdrant) throw new Error("Test backend did not configure Qdrant");

  const entityIds = {} as Record<DocumentKey, string>;
  const chunkIdsByText = new Map<string, string>();
  const createdNamedEntityIds: string[] = [];

  onTestFinished(async () => {
    for (const contentId of Object.values(entityIds)) {
      await runBoundaryEffect(qdrant.deleteContentPoints(contentId));
    }
    if (createdNamedEntityIds.length > 0) {
      await backend.db.query(
        "delete from public.named_entities where id = any($1::uuid[])",
        [createdNamedEntityIds],
      );
    }
    await backend.close();
  });

  for (const doc of CAPTURED_DOCUMENTS) {
    const id = crypto.randomUUID();
    entityIds[doc.key] = id;
    await backend.db.query(
      `insert into public.content_entities (id, type, user_id, metadata)
       values ($1, 'web', $2, $3::jsonb)`,
      [id, user.id, JSON.stringify({ title: doc.title, text: doc.body })],
    );
    const { rows } = await backend.db.query<{ id: string }>(
      `insert into public.user_content_entities (user_id, content_id)
       values ($1, $2) returning id`,
      [user.id, id],
    );
    const persisted = await runBoundaryEffect(
      persistSelectorChunks({
        deps,
        userId: user.id,
        parentContentEntityId: id,
        parentLibraryId: rows[0]!.id,
        parentContentType: "web",
        skipStaleCleanup: true,
        selectorChunks: buildGenericSelectorChunkSpecs([
          { type: "title", fieldKey: "title", text: doc.title, index: 0 },
          { type: "text", fieldKey: "body", text: doc.body, index: 1 },
          { type: "chunk", fieldKey: "note", text: doc.note, index: 2 },
        ]).map((spec) => ({
          ...spec,
          selectorContentId: crypto.randomUUID(),
          selectorLibraryId: rows[0]!.id,
          externalId: `${id}:${spec.fieldKey}`,
        })),
      }),
    );
    for (const chunk of persisted.chunks) {
      chunkIdsByText.set(chunk.text, chunk.searchChunkId);
    }
    await runBoundaryEffect(
      deps.searchWorkflow.syncSearchContentChunks({
        entityId: id,
        chunks: await deps.storage.search.getSearchChunks({
          contentEntityId: id,
        }),
      }),
    );
    const missing = await Effect.runPromise(
      qdrant.updateDenseVectors(
        persisted.chunks.map((chunk) => ({
          id: chunk.searchChunkId,
          dense: capturedVector(chunk.text),
        })),
      ),
    );
    expect(missing).toEqual([]);
  }

  const context = {
    apiUrl: getSearchRouting(deps).restUrl,
    ...getDirectRpcAuthContext(deps),
  };
  const retrieve = (payload: Record<string, unknown>) =>
    deps.searchWorkflow.retrieve({
      params: {
        rpcName: "hybrid_search_v2",
        payload: {
          p_user_id: user.id,
          p_limit: 5,
          p_relevance_threshold: 0.5,
          ...payload,
        },
      },
      context,
      configuration: {},
    });

  return {
    backend,
    entityIds,
    chunkIdsByText,
    createdNamedEntityIds,
    capturedVector,
    retrieve,
  };
}

test("resolves and ranks real documents from chunk-only dense candidates in both page-1 and wide pools", async () => {
  const { entityIds, capturedVector, retrieve } = await setupCapturedLibrary();

  // Page-1 single-step dense search through qdrant_hybrid_search_v1.
  const iranRows = (await retrieve({
    p_query_embedding: toPgVector(
      capturedVector("saved things about Iran tweet"),
    ),
    p_ranking_config: { internalCandidateLimit: 256 },
  })) as SearchRow[];
  expect(resultIds(iranRows).slice(0, 2).toSorted()).toEqual(
    [entityIds.iranBriefing, entityIds.iranDiplomacy].toSorted(),
  );
  expect(iranRows[0]?.vector_score).toBeGreaterThan(0.5);

  // Page-1 single-step dense search through qdrant_rerank_candidates_v1.
  const crisprRows = (await retrieve({
    p_query_embedding: toPgVector(
      capturedVector("Biotech CRISPR funding watch"),
    ),
    p_ranking_config: {
      internalCandidateLimit: 256,
      internalOutputMode: "ranking",
    },
  })) as SearchRow[];
  expect(resultIds(crisprRows)[0]).toBe(entityIds.biotechCrispr);
  expect(resultIds(crisprRows).slice(0, 2).toSorted()).toEqual(
    [entityIds.biotechCrispr, entityIds.biotechPlatform].toSorted(),
  );
  expect(crisprRows[0]?.vector_score).toBeGreaterThan(0.5);

  // Wide-pool two-step grouped dense search through qdrant_rerank_candidates_v1.
  const wideRows = (await retrieve({
    p_query_embedding: toPgVector(
      capturedVector("CRISPR tooling and drug discovery dominate the notes."),
    ),
    p_ranking_config: {
      internalCandidateLimit: 1000,
      internalOutputMode: "ranking",
    },
  })) as SearchRow[];
  expect(resultIds(wideRows)[0]).toBe(entityIds.biotechPlatform);
  expect(resultIds(wideRows).slice(0, 2).toSorted()).toEqual(
    [entityIds.biotechCrispr, entityIds.biotechPlatform].toSorted(),
  );
  expect(wideRows[0]?.vector_score).toBeGreaterThan(0.5);
});

test("preserves strict AND named-entity results when the qualifying chunk is discovered only through a semantic anchor", async () => {
  const {
    backend,
    entityIds,
    chunkIdsByText,
    createdNamedEntityIds,
    capturedVector,
    retrieve,
  } = await setupCapturedLibrary();

  const titleChunkText = "Iran conflict briefing";
  const watchpointsChunkText =
    "Regional escalation watchpoints matter for a tweet draft.";
  const titleChunkId = chunkIdsByText.get(titleChunkText);
  const watchpointsChunkId = chunkIdsByText.get(watchpointsChunkText);
  expect(titleChunkId).toEqual(expect.any(String));
  expect(watchpointsChunkId).toEqual(expect.any(String));

  const { rows: namedEntityRows } = await backend.db.query<{ id: string }>(
    `insert into public.named_entities (canonical_name, kind)
     values ('Iran', 'location')
     returning id`,
  );
  const namedEntityId = namedEntityRows[0]!.id;
  createdNamedEntityIds.push(namedEntityId);

  // "Iran" is mentioned in iranBriefing's title chunk ("Iran conflict briefing")
  // and associated at the document level, so iranBriefing's note chunk inherits
  // page-level named-entity evidence.
  await backend.db.query(
    `insert into public.content_entity_named_entities
       (content_entity_id, named_entity_id, extraction_certainty, evidence_count)
     values ($1, $2, 'likely', 1)`,
    [entityIds.iranBriefing, namedEntityId],
  );
  await backend.db.query(
    `insert into public.content_search_chunk_named_entities
       (content_entity_id, search_chunk_id, named_entity_id, mention_text, normalized_mention, extraction_certainty)
     values ($1, $2, $3, 'Iran', 'iran', 'likely')`,
    [entityIds.iranBriefing, titleChunkId, namedEntityId],
  );

  // For the captured query "Iran conflict briefing" with
  // internalCandidateLimit = 1 (primary chunk limit = 2), the named-entity
  // dense query selects only iranBriefing's title and body chunks (cos 1.00
  // and 0.76), neither of which contains "watchpoints". The note chunk
  // "Regional escalation watchpoints matter for a tweet draft." (cos 0.56) is
  // discovered only through the semantic anchor; under strict AND mode
  // ("iran watchpoints"), SQL preserves page-level named-entity evidence for
  // that chunk only when strict named-entity requirements cover it.
  const rows = (await retrieve({
    p_query_text: "iran watchpoints",
    p_query_text_match_mode: "AND",
    p_query_embedding: toPgVector(capturedVector(titleChunkText)),
    p_anchor_groups: [{ key: "iran", exact_terms: ["iran"] }],
    p_anchor_embeddings: [
      {
        key: "watchpoints",
        embedding: capturedVector(watchpointsChunkText),
        weight: 1,
      },
    ],
    p_ranking_config: {
      internalCandidateLimit: 1,
      namedEntityRetrieval: {
        version: "named-entity-query-v1",
        entities: [
          {
            namedEntityId,
            mentionKey: "iran",
            role: "subject",
            confidence: 0.9,
            anchorKeys: ["iran"],
          },
        ],
      },
    },
  })) as SearchRow[];

  const iranRow = rows.find(
    (row) => row.payload?.id === entityIds.iranBriefing,
  );
  expect(iranRow?.payload?.namedEntityEvidence).toContainEqual(
    expect.objectContaining({
      namedEntityId,
      chunkId: watchpointsChunkId,
      association: "page",
    }),
  );
});
