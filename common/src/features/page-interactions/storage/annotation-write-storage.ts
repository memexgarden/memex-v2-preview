import type { AnnotationEntity } from "@app/common/features/page-interactions/types";
import type { CommonDataClient } from "@app/common/features/core/database/database-client-types";
import { toCommonJson } from "@app/common/features/core/utils/content/content-entity-row-normalization";
import {
  resolveContentEntityIdForUser,
  findLibraryEntryId,
} from "./library-entry-lookup-storage";

export async function setAnnotationPrivate(
  db: CommonDataClient,
  params: {
    annotationId: string;
    isPrivate: boolean;
  },
): Promise<void> {
  const { error } = await db.rpc("set_annotation_private", {
    p_annotation_id: params.annotationId,
    p_is_private: params.isPrivate,
  });

  if (error) {
    throw new Error(
      `Failed to set annotation privacy for ${params.annotationId}: ${error.message}`,
    );
  }
}

export async function updateAnnotationEntity(
  db: CommonDataClient,
  id: string,
  data: AnnotationEntity,
): Promise<AnnotationEntity> {
  const { data: libraryRow, error: libraryLookupError } = await db
    .from("user_content_entities")
    .select("content_id")
    .eq("id", id)
    .maybeSingle();

  if (libraryLookupError) {
    throw new Error(
      `Failed to resolve annotation ID ${id}: ${libraryLookupError.message}`,
    );
  }

  const resolvedAnnotationEntityId = libraryRow?.content_id ?? id;

  const { data: entity, error: fetchError } = await db
    .from("content_entities")
    .select("metadata")
    .eq("id", resolvedAnnotationEntityId)
    .maybeSingle();

  if (fetchError || !entity) {
    throw new Error(
      `Annotation entity not found for id ${id} (resolved content id ${resolvedAnnotationEntityId})`,
    );
  }

  const metadata = (entity.metadata as Record<string, unknown>) || {};
  metadata.content = data.content;

  const { data: updatedEntity, error: updateError } = await db
    .from("content_entities")
    .update({
      metadata: toCommonJson(metadata),
      updated_at: new Date().toISOString(),
    })
    .eq("id", resolvedAnnotationEntityId)
    .select("id")
    .maybeSingle();

  if (updateError) {
    throw new Error(
      `Failed to update annotation entity ${id} (resolved content id ${resolvedAnnotationEntityId}): ${updateError.message}`,
    );
  }
  if (!updatedEntity) {
    throw new Error(
      `Failed to update annotation entity ${id} (resolved content id ${resolvedAnnotationEntityId}): no rows were updated`,
    );
  }

  return data;
}

export async function createReferenceBetweenUserLibraryEntries(
  db: CommonDataClient,
  userId: string,
  sourceLibraryId: string,
  targetLibraryId: string,
): Promise<{ id: string }> {
  const [sourceContentId, targetContentId] = await Promise.all([
    resolveContentEntityIdForUser(db, {
      userId,
      idOrContentId: sourceLibraryId,
    }),
    resolveContentEntityIdForUser(db, {
      userId,
      idOrContentId: targetLibraryId,
    }),
  ]);

  if (!sourceContentId) {
    throw new Error(`Source content entity not found for ${sourceLibraryId}`);
  }
  if (!targetContentId) {
    throw new Error(`Target content entity not found for ${targetLibraryId}`);
  }

  try {
    const { data: inserted, error } = await db
      .from("content_entities_relationships")
      .upsert(
        {
          source_id: sourceContentId,
          target_id: targetContentId,
        },
        {
          onConflict: "source_id,target_id,relationship_type",
        },
      )
      .select("id")
      .single();
    if (error) throw error;
    return { id: (inserted as { id: string }).id };
  } catch (error) {
    console.error("error", error);
    throw error;
  }
}

export async function createReferenceBetweenUserLibraryEntriesByContentId(
  db: CommonDataClient,
  userId: string,
  sourceContentId: string,
  targetContentId: string,
): Promise<{ id: string }> {
  const resolvedSourceLibraryId = await findLibraryEntryId(
    db,
    sourceContentId,
    userId,
  );
  if (!resolvedSourceLibraryId) {
    throw new Error(
      `Source user library entry not found for ${sourceContentId}`,
    );
  }

  const resolvedTargetLibraryId = await findLibraryEntryId(
    db,
    targetContentId,
    userId,
  );
  if (!resolvedTargetLibraryId) {
    throw new Error(
      `Target user library entry not found for ${targetContentId}`,
    );
  }

  return createReferenceBetweenUserLibraryEntries(
    db,
    userId,
    resolvedSourceLibraryId,
    resolvedTargetLibraryId,
  );
}

async function resolveLibraryContentMap(
  db: CommonDataClient,
  params: {
    userId: string;
    libraryIds: string[];
  },
): Promise<Map<string, string>> {
  if (params.libraryIds.length === 0) {
    return new Map();
  }

  const { data, error } = await db
    .from("user_content_entities")
    .select("id, content_id")
    .eq("user_id", params.userId)
    .in("id", params.libraryIds);

  if (error) {
    throw error;
  }

  return new Map(
    (data ?? []).flatMap((row) =>
      typeof row.id === "string" && typeof row.content_id === "string"
        ? [[row.id, row.content_id] as const]
        : [],
    ),
  );
}
