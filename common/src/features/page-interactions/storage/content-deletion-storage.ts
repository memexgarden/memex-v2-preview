import type { ContentEntity } from "@app/common/features/page-interactions/types";
import type { CommonDataClient } from "@app/common/features/core/database/database-client-types";
import type { ContentEntityRelationshipRow } from "./types";

export async function getUserOwnedAnnotationIdsForPage(
  db: CommonDataClient,
  params: {
    pageContentId: string;
    userId: string;
  },
): Promise<string[]> {
  const { data: incomingRows, error: incomingRowsError } = await db
    .from("content_entities_relationships")
    .select("source_id")
    .eq("target_id", params.pageContentId);

  if (incomingRowsError) {
    throw incomingRowsError;
  }

  const incomingSourceIds = [
    ...new Set(
      (incomingRows ?? [])
        .map((row) => row.source_id)
        .filter((id): id is string => typeof id === "string" && id.length > 0),
    ),
  ];

  if (incomingSourceIds.length === 0) {
    return [];
  }

  const { data: annotationRows, error: annotationRowsError } = await db
    .from("content_entities")
    .select("id")
    .in("id", incomingSourceIds)
    .eq("type", "annotation")
    .eq("user_id", params.userId);

  if (annotationRowsError) {
    throw annotationRowsError;
  }

  return (annotationRows ?? [])
    .map((row) => row.id)
    .filter((id): id is string => typeof id === "string" && id.length > 0);
}

export async function getUserOwnedSelectorIdsForDeletedAnnotations(
  db: CommonDataClient,
  params: {
    annotationContentIds: string[];
    userId: string;
  },
): Promise<string[]> {
  const annotationContentIds = [...new Set(params.annotationContentIds)];
  if (annotationContentIds.length === 0) {
    return [];
  }

  const { data: referenceRows, error: referenceRowsError } = await db
    .from("content_entities_relationships")
    .select("target_id")
    .in("source_id", annotationContentIds);

  if (referenceRowsError) {
    throw referenceRowsError;
  }

  const referencedIds = [
    ...new Set(
      (referenceRows ?? [])
        .map((row) => row.target_id)
        .filter((id): id is string => typeof id === "string" && id.length > 0),
    ),
  ];

  if (referencedIds.length === 0) {
    return [];
  }

  const { data: selectorRows, error: selectorRowsError } = await db
    .from("content_entities")
    .select("id")
    .in("id", referencedIds)
    .eq("type", "selector")
    .eq("user_id", params.userId);

  if (selectorRowsError) {
    throw selectorRowsError;
  }

  const userOwnedSelectorIds = (selectorRows ?? [])
    .map((row) => row.id)
    .filter((id): id is string => typeof id === "string" && id.length > 0);

  if (userOwnedSelectorIds.length === 0) {
    return [];
  }

  const { data: remainingReferenceRows, error: remainingReferenceError } =
    await db
      .from("content_entities_relationships")
      .select("source_id, target_id")
      .in("target_id", userOwnedSelectorIds)
      .not("source_id", "in", `(${annotationContentIds.join(",")})`);

  if (remainingReferenceError) {
    throw remainingReferenceError;
  }

  const stillReferencedSelectorIds = new Set(
    (remainingReferenceRows ?? [])
      .map((row) => row.target_id)
      .filter((id): id is string => typeof id === "string" && id.length > 0),
  );

  return userOwnedSelectorIds.filter(
    (selectorId) => !stillReferencedSelectorIds.has(selectorId),
  );
}

export async function deleteUserLibraryLinksForContentIds(
  db: CommonDataClient,
  params: {
    userId: string;
    contentIds: string[];
  },
): Promise<void> {
  const contentIds = [...new Set(params.contentIds)];
  if (contentIds.length === 0) {
    return;
  }

  const { error } = await db.rpc("memex_delete_user_library_links", {
    p_user_id: params.userId,
    p_content_ids: contentIds,
  });
  if (error) throw error;
}

export async function deleteRelationshipsForContentIds(
  db: CommonDataClient,
  contentIds: string[],
): Promise<void> {
  const uniqueContentIds = [...new Set(contentIds)];
  if (uniqueContentIds.length === 0) {
    return;
  }

  const { error: sourceError } = await db
    .from("content_entities_relationships")
    .delete()
    .in("source_id", uniqueContentIds);

  if (sourceError) {
    throw sourceError;
  }

  const { error: targetError } = await db
    .from("content_entities_relationships")
    .delete()
    .in("target_id", uniqueContentIds);

  if (targetError) {
    throw targetError;
  }
}

export async function deleteRelationshipsBySourceId(
  db: CommonDataClient,
  contentId: string,
): Promise<void> {
  const { error } = await db
    .from("content_entities_relationships")
    .delete()
    .eq("source_id", contentId);

  if (error) {
    throw error;
  }
}

export async function deleteRelationshipsByTargetId(
  db: CommonDataClient,
  contentId: string,
): Promise<void> {
  const { error } = await db
    .from("content_entities_relationships")
    .delete()
    .eq("target_id", contentId);

  if (error) {
    throw error;
  }
}

export async function deleteUserOwnedContentEntityRows(
  db: CommonDataClient,
  params: {
    userId: string;
    contentIds: string[];
    type: ContentEntity["type"];
  },
): Promise<void> {
  const contentIds = [...new Set(params.contentIds)];
  if (contentIds.length === 0) {
    return;
  }

  const { error } = await db
    .from("content_entities")
    .delete()
    .in("id", contentIds)
    .eq("type", params.type)
    .eq("user_id", params.userId);

  if (error) {
    throw error;
  }
}

export async function deletePageContentAndLibraryLink(
  db: CommonDataClient,
  params: {
    pageContentId: string;
    userId: string;
  },
): Promise<string[]> {
  const { data, error } = await db.rpc(
    "memex_delete_page_content_and_library_link",
    {
      p_user_id: params.userId,
      p_content_id: params.pageContentId,
    },
  );
  if (error) throw error;
  return (data ?? []).map((row) => row.id);
}

export async function getUserOwnedSelectorIdsReferencedByAnnotation(
  db: CommonDataClient,
  params: {
    annotationContentId: string;
    userId: string;
  },
): Promise<string[]> {
  const { data: referenceRows, error: referenceRowsError } = await db
    .from("content_entities_relationships")
    .select("target_id")
    .eq("source_id", params.annotationContentId);

  if (referenceRowsError) {
    throw referenceRowsError;
  }

  const targetIds = [
    ...new Set(
      (referenceRows ?? [])
        .map((row) => row.target_id)
        .filter(
          (targetId): targetId is string =>
            typeof targetId === "string" && targetId.length > 0,
        ),
    ),
  ];

  if (targetIds.length === 0) {
    return [];
  }

  const { data: selectorRows, error: selectorRowsError } = await db
    .from("content_entities")
    .select("id")
    .in("id", targetIds)
    .eq("type", "selector")
    .eq("user_id", params.userId);

  if (selectorRowsError) {
    throw selectorRowsError;
  }

  return (selectorRows ?? [])
    .map((row) => row.id)
    .filter((id): id is string => typeof id === "string" && id.length > 0);
}

export async function getSelectorIdsWithNoNonAnchorReferences(
  db: CommonDataClient,
  selectorIds: string[],
): Promise<string[]> {
  const uniqueSelectorIds = [...new Set(selectorIds)];
  if (uniqueSelectorIds.length === 0) {
    return [];
  }

  const { data: relationshipRows, error: relationshipRowsError } = await db
    .from("content_entities_relationships")
    .select("source_id, target_id")
    .or(
      `source_id.in.(${uniqueSelectorIds.join(",")}),target_id.in.(${uniqueSelectorIds.join(",")})`,
    );

  if (relationshipRowsError) {
    throw relationshipRowsError;
  }

  const nonAnchorReferencesBySelectorId = new Set<string>();
  for (const row of (relationshipRows ??
    []) as ContentEntityRelationshipRow[]) {
    if (uniqueSelectorIds.includes(row.target_id)) {
      nonAnchorReferencesBySelectorId.add(row.target_id);
    }
  }

  return uniqueSelectorIds.filter(
    (selectorId) => !nonAnchorReferencesBySelectorId.has(selectorId),
  );
}
