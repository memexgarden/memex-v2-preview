import { Effect } from "effect";
import { attempt, attemptWrite } from "../../../core/utils/attempt";
import { EMBED_MODEL } from "../../utils/constants";
import { sha256Hex } from "../../utils/search-query-embedding-cache";
import type {
  IndexingContext,
  PendingEmbedding,
  ResolvedEmbedding,
} from "./types";

const PREFIX = "embeddingBatch";

export function embeddingCheckpoints(
  context: IndexingContext,
  userId: string | null,
  items: PendingEmbedding[],
) {
  return Effect.gen(function* () {
    const { deps, processingRequestId: requestId, row } = context;
    const qdrant = deps.storage.searchQdrant;
    if (!requestId || !userId || !qdrant || row.user_id !== userId) return;
    const request = yield* attempt(() =>
      deps.storage.contentProcessing.loadRequest(requestId),
    );
    if (request?.user_id !== userId || request.content_entity_id !== row.id)
      return;
    const revision = yield* attempt(() =>
      deps.storage.search.getQdrantContentRevision(row.id),
    );
    const digest = (id: string, text: string, vector: number[]) =>
      attempt(() =>
        sha256Hex([
          requestId,
          userId,
          row.id,
          revision,
          EMBED_MODEL,
          id,
          text,
          vector,
        ]),
      );
    const saved = new Map<string, unknown>();
    for (const [key, batch] of Object.entries(request.result_payload ?? {})) {
      if (!key.startsWith(PREFIX) || !batch || typeof batch !== "object")
        continue;
      for (const [id, hash] of Object.entries(batch)) {
        saved.set(id, saved.has(id) ? null : hash);
      }
    }
    const recovered = new Map<string, number[]>();
    const candidates = items.flatMap(({ searchChunkId, text }) =>
      searchChunkId && typeof saved.get(searchChunkId) === "string"
        ? [{ id: searchChunkId, text }]
        : [],
    );
    if (candidates.length) {
      // Lexical preparation can replace the payload revision of an old vector.
      const vectors = yield* qdrant.readEmbeddingVectors({
        ids: candidates.map(({ id }) => id),
        contentId: row.id,
        revision,
      });
      for (const { id, text } of candidates) {
        const vector = vectors.get(id);
        if (vector && saved.get(id) === (yield* digest(id, text, vector)))
          recovered.set(id, vector);
      }
    }

    // Reuse one result field per concurrent write so long chats stay bounded.
    const free: number[] = [];
    let next = 0;
    return {
      revision,
      recovered,
      save: (rows: ResolvedEmbedding[]) =>
        Effect.gen(function* () {
          const slot = free.pop() ?? next++;
          const hashes: Record<string, string> = {};
          for (const item of rows) {
            if (!item.searchChunkId || !item.sourceText) continue;
            // Qdrant stores cosine vectors as unit-length float32 values.
            if (!recovered.has(item.searchChunkId)) {
              const norm = Math.hypot(...item.embedding);
              item.embedding = item.embedding.map((value) =>
                Math.fround(value / norm),
              );
            }
            hashes[item.searchChunkId] = yield* digest(
              item.searchChunkId,
              item.sourceText,
              item.embedding,
            );
          }
          yield* attemptWrite(() =>
            deps.searchRuntimeWorkflow.patchContentProcessingResult({
              deps,
              requestId,
              resultPatch: { [PREFIX + slot]: hashes },
            }),
          );
          return () => free.push(slot);
        }),
    };
  });
}
