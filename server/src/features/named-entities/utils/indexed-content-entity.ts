import { Effect } from "effect";
import { fromPromise } from "./from-promise";
import type { ContentBodiesWorkflow } from "../../content-bodies/types";
import {
  isObjectRecord,
  type ContentEntityRow,
  type NamedEntityIndexingJobRow,
} from "./named-entity-indexing-types";
import type { NamedEntityIndexingStorageInterface } from "../storage/types";

export function patchContentEntityMetadata(params: {
  storage: Pick<
    NamedEntityIndexingStorageInterface,
    "loadContentEntity" | "updateContentEntityMetadata"
  >;
  contentBodies: ContentBodiesWorkflow;
  entityId: string;
  indexingGenerationId: string;
  metadataPatch: Record<string, unknown>;
}): Effect.Effect<void, unknown> {
  const {
    storage,
    contentBodies,
    entityId,
    indexingGenerationId,
    metadataPatch,
  } = params;
  return Effect.uninterruptibleMask((restore) =>
    Effect.gen(function* () {
      const row = yield* restore(
        fromPromise(() => loadContentEntity({ storage, entityId })),
      );
      if (
        !row ||
        !isObjectRecord(row.metadata) ||
        row.metadata.named_entity_generation_id !== indexingGenerationId
      ) {
        return;
      }

      const currentMetadata = row.metadata;
      // A stop must not give the attempt back between the upload and the update.
      const metadata = yield* fromPromise(() =>
        contentBodies.offloadMetadataBodies(entityId, {
          ...currentMetadata,
          ...metadataPatch,
        }),
      );
      yield* fromPromise(() =>
        storage.updateContentEntityMetadata({
          entityId,
          indexingGenerationId,
          metadata,
        }),
      );
    }),
  );
}

export async function loadContentEntity(params: {
  storage: Pick<NamedEntityIndexingStorageInterface, "loadContentEntity">;
  entityId: string;
}): Promise<ContentEntityRow | null> {
  return params.storage.loadContentEntity(params.entityId);
}

export function isCurrentGeneration(params: {
  contentEntity: ContentEntityRow;
  job: NamedEntityIndexingJobRow;
}): boolean {
  const { metadata } = params.contentEntity;
  return (
    isObjectRecord(metadata) &&
    metadata.named_entity_generation_id === params.job.indexing_generation_id
  );
}

export function buildContentRow(
  contentEntity: ContentEntityRow,
): Record<string, unknown> {
  return {
    id: contentEntity.id,
    type: contentEntity.type,
    ...(isObjectRecord(contentEntity.metadata) ? contentEntity.metadata : {}),
  };
}
