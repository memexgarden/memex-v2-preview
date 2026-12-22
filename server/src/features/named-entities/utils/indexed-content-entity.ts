import type { ContentBodiesWorkflow } from "../../content-bodies/types";
import type { NamedEntityIndexingStorageInterface } from "../storage/named-entity-indexing-storage";
import {
  isObjectRecord,
  type ContentEntityRow,
  type NamedEntityIndexingJobRow,
} from "./named-entity-indexing-types";

export async function patchContentEntityMetadata(params: {
  storage: Pick<
    NamedEntityIndexingStorageInterface,
    "loadContentEntity" | "updateContentEntityMetadata"
  >;
  contentBodies: ContentBodiesWorkflow;
  entityId: string;
  indexingGenerationId: string;
  metadataPatch: Record<string, unknown>;
}): Promise<void> {
  const row = await loadContentEntity({
    storage: params.storage,
    entityId: params.entityId,
  });
  if (!row) {
    return;
  }

  const currentMetadata = isObjectRecord(row.metadata) ? row.metadata : {};
  if (
    currentMetadata.named_entity_generation_id !== params.indexingGenerationId
  ) {
    return;
  }

  // The whole metadata is rewritten, so offload any inline bodies first.
  const metadata = await params.contentBodies.offloadMetadataBodies(
    params.entityId,
    {
      ...currentMetadata,
      ...params.metadataPatch,
    },
  );
  await params.storage.updateContentEntityMetadata({
    entityId: params.entityId,
    indexingGenerationId: params.indexingGenerationId,
    metadata,
  });
}

export async function loadContentEntity(params: {
  storage: Pick<NamedEntityIndexingStorageInterface, "loadContentEntity">;
  entityId: string;
}): Promise<ContentEntityRow | null> {
  return params.storage.loadContentEntity(params.entityId);
}

function getCurrentNamedEntityGeneration(
  row: ContentEntityRow | null,
): string | null {
  const metadata = isObjectRecord(row?.metadata) ? row.metadata : {};
  return typeof metadata.named_entity_generation_id === "string"
    ? metadata.named_entity_generation_id
    : null;
}

export async function isCurrentGeneration(params: {
  storage: Pick<NamedEntityIndexingStorageInterface, "loadContentEntity">;
  job: NamedEntityIndexingJobRow;
}): Promise<boolean> {
  const row = await loadContentEntity({
    storage: params.storage,
    entityId: params.job.entity_id,
  });
  return (
    getCurrentNamedEntityGeneration(row) === params.job.indexing_generation_id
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
