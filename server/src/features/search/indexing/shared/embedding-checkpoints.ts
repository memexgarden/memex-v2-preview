import { Effect } from "effect";
import { chunkArray } from "@app/common/features/core/utils/chunk-array";
import { attempt } from "../../../core/utils/attempt";
import { EMBED_MODEL } from "../../utils/constants";
import { sha256Hex } from "../../utils/search-query-embedding-cache";
import type { ContentEmbeddingLogicDeps, ResolvedEmbedding } from "./types";

type Storage = ContentEmbeddingLogicDeps["storage"];

export function embeddingCheckpoints({
  storage,
  userId,
  entityId,
  chunks,
}: {
  storage: Storage;
  userId: string;
  entityId: string;
  chunks: Awaited<ReturnType<Storage["search"]["getSearchChunks"]>>;
}) {
  return Effect.gen(function* () {
    const qdrant = storage.searchQdrant;
    if (!qdrant) return;
    const digest = (
      revision: number,
      id: string,
      text: string,
      vector: number[],
    ) =>
      attempt(() =>
        sha256Hex([userId, entityId, revision, EMBED_MODEL, id, text, vector]),
      );
    const pending = new Map(
      chunks.flatMap(({ id, text, metadata, model_version }) =>
        model_version === null &&
        metadata &&
        typeof metadata === "object" &&
        !Array.isArray(metadata)
          ? [[id, { text, metadata }] as const]
          : [],
      ),
    );
    const recovered = new Map<string, { text: string; vector: number[] }>();
    const ids = [...pending].flatMap(([id, chunk]) =>
      typeof chunk.metadata.embeddingDigest === "string" ? [id] : [],
    );
    const revision = ids.length
      ? yield* attempt(() => storage.search.getQdrantContentRevision(entityId))
      : null;
    if (revision !== null)
      for (const batch of chunkArray(ids, 64)) {
        const vectors = yield* qdrant.readEmbeddingVectors({
          ids: batch,
          contentId: entityId,
          revision,
        });
        for (const id of batch) {
          const chunk = pending.get(id)!;
          const vector = vectors.get(id);
          if (
            vector &&
            chunk.metadata.embeddingDigest ===
              (yield* digest(revision, id, chunk.text, vector))
          )
            recovered.set(id, { text: chunk.text, vector });
        }
      }
    return {
      recovered,
      revision,
      save: (rows: ResolvedEmbedding[], preparedRevision: number) =>
        Effect.gen(function* () {
          const digests = new Map<string, string>();
          for (const item of rows) {
            const id = item.searchChunkId;
            if (!id || recovered.has(id)) continue;
            const chunk = pending.get(id);
            if (!chunk || chunk.text !== item.sourceText) continue;
            // Qdrant stores cosine vectors as unit-length float32 values.
            const norm = Math.hypot(...item.embedding);
            item.embedding = item.embedding.map((value) =>
              Math.fround(value / norm),
            );
            digests.set(
              id,
              yield* digest(preparedRevision, id, chunk.text, item.embedding),
            );
          }
          // Metadata can change while the provider computes the vectors.
          const currentRows = yield* storage.search.readEmbeddingMetadata(
            entityId,
            digests.keys(),
          );
          if (
            currentRows.some(
              ({ metadata }) =>
                metadata &&
                typeof metadata === "object" &&
                "embeddingDigest" in metadata,
            )
          ) {
            const current = yield* attempt(() =>
              storage.search.getQdrantContentRevision(entityId),
            );
            if (current !== preparedRevision)
              return yield* Effect.fail(
                new Error("Chat embedding revision changed"),
              );
          }
          yield* Effect.forEach(
            currentRows,
            ({ id, metadata, updated_at }) => {
              if (
                !metadata ||
                typeof metadata !== "object" ||
                Array.isArray(metadata)
              )
                return Effect.fail(new Error("Invalid chat chunk metadata"));
              return storage.search.saveEmbeddingMetadata({
                id,
                contentId: entityId,
                updatedAt: updated_at,
                metadata: { ...metadata, embeddingDigest: digests.get(id)! },
              });
            },
            { concurrency: 4, discard: true },
          );
        }),
    };
  });
}
