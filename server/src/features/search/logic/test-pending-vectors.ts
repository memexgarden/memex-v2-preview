import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import type { TestBackend } from "../../core/tests/api";
import { createDeterministicEmbedding } from "../../core/tests/test-open-router-responses";
import type { QdrantSearchStorageInterface } from "../storage/types";

export async function changePendingVectors({
  backend,
  state,
  pending,
  processingRequestId,
  contentId,
  qdrant,
}: {
  backend: TestBackend;
  state: string;
  pending: string[];
  processingRequestId: string;
  contentId: string;
  qdrant: QdrantSearchStorageInterface;
}) {
  if (state === "intact") return [];
  if (state === "ambiguous") {
    await backend.db.query(
      `update public.content_processing_requests
       set result_payload = result_payload || jsonb_build_object('embeddingBatch1', result_payload->'embeddingBatch0')
       where id = $1`,
      [processingRequestId],
    );
    return pending;
  }
  if (state === "stale") {
    await backend.db.query("select public.enqueue_qdrant_search_content($1)", [
      contentId,
    ]);
    return pending;
  }
  const { rows } = await backend.db.query<{ id: string }>(
    `select id from public.content_search_chunks c where content_entity_id = $1 and public.chunk_text(c) = $2`,
    [contentId, pending[0]],
  );
  const { id } = rows[0]!;
  if (state === "missing")
    await runBoundaryEffect(qdrant.deleteDenseVector(id));
  else
    await runBoundaryEffect(
      qdrant.updateDenseVectors([
        { id, dense: createDeterministicEmbedding(pending[1]!) },
      ]),
    );
  return pending.slice(0, 1);
}
