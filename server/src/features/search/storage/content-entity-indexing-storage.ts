import type { Tables } from "@app/common/features/core/database/database.types";
import type { CommonJson } from "@app/common/features/core/database/database-client-types";
import type { BackendDatabaseClient } from "../../core/database/database";

export async function updateContentEntityMetadata(
  db: BackendDatabaseClient,
  params: {
    contentEntityId: string;
    metadata: CommonJson;
  },
): Promise<void> {
  const { error } = await db
    .from("content_entities")
    .update({ metadata: params.metadata })
    .eq("id", params.contentEntityId);
  if (error) {
    throw error;
  }
}

export async function getContentEntityMetadataByIds(
  db: BackendDatabaseClient,
  contentEntityIds: string[],
): Promise<Array<{ id: string; metadata: CommonJson | null }>> {
  const { data, error } = await db
    .from("content_entities")
    .select("id, metadata")
    .in("id", contentEntityIds);
  if (error) {
    throw error;
  }
  return data ?? [];
}

export async function getContentEntityUserId(
  db: BackendDatabaseClient,
  contentEntityId: string,
): Promise<string | null> {
  const { data, error } = await db
    .from("content_entities")
    .select("user_id")
    .eq("id", contentEntityId)
    .maybeSingle();
  if (error) {
    throw error;
  }
  return data?.user_id ?? null;
}

export async function getContentEntityIdentity(
  db: BackendDatabaseClient,
  contentEntityId: string,
): Promise<{
  id: string;
  type: string;
  user_id: string | null;
} | null> {
  const { data, error } = await db
    .from("content_entities")
    .select("id, type, user_id")
    .eq("id", contentEntityId)
    .maybeSingle();
  if (error) {
    throw error;
  }
  return data;
}

export async function findContentEntityByTypeAndExternalId(
  db: BackendDatabaseClient,
  params: {
    type: Tables<"content_entities">["type"];
    externalId: string;
  },
): Promise<{
  id: string;
  metadata: CommonJson | null;
  lifecycle_status: string | null;
} | null> {
  const { data, error } = await db
    .from("content_entities")
    .select("id, metadata, lifecycle_status")
    .eq("type", params.type)
    .eq("external_id", params.externalId)
    .maybeSingle();
  if (error) {
    throw error;
  }
  return data;
}

export async function getContentEntitiesForSourceContext(
  db: BackendDatabaseClient,
  contentEntityIds: string[],
): Promise<
  Array<{
    id: string;
    type: string;
    metadata: CommonJson | null;
    external_id: string | null;
  }>
> {
  const { data, error } = await db
    .from("content_entities")
    .select("id, type, metadata, external_id")
    .in("id", contentEntityIds);
  if (error) {
    throw error;
  }
  return data ?? [];
}

export async function getContentEntitiesForAnnotation(
  db: BackendDatabaseClient,
  contentEntityIds: string[],
): Promise<Array<{ id: string; type: string; metadata: CommonJson | null }>> {
  const { data, error } = await db
    .from("content_entities")
    .select("id, type, metadata")
    .in("id", contentEntityIds);
  if (error) {
    throw error;
  }
  return data ?? [];
}

export async function getSelectorRows(
  db: BackendDatabaseClient,
  selectorIds: string[],
): Promise<Array<{ id: string; metadata: CommonJson | null }>> {
  const { data, error } = await db
    .from("content_entities")
    .select("id, metadata")
    .in("id", selectorIds)
    .eq("type", "selector");
  if (error) {
    throw error;
  }
  return data ?? [];
}

export async function getSelectorMetadataRows(
  db: BackendDatabaseClient,
  selectorIds: string[],
): Promise<Array<{ metadata: CommonJson | null }>> {
  const { data, error } = await db
    .from("content_entities")
    .select("metadata")
    .eq("type", "selector")
    .in("id", selectorIds);
  if (error) {
    throw error;
  }
  return data ?? [];
}

export async function getExistingContentEntityIds(
  db: BackendDatabaseClient,
  contentEntityIds: string[],
): Promise<string[]> {
  const { data, error } = await db
    .from("content_entities")
    .select("id")
    .in("id", contentEntityIds);
  if (error) {
    throw error;
  }
  return (data ?? []).map((row) => row.id);
}

export async function getContentEntityId(
  db: BackendDatabaseClient,
  contentEntityId: string,
): Promise<string | null> {
  const { data, error } = await db
    .from("content_entities")
    .select("id")
    .eq("id", contentEntityId)
    .maybeSingle();
  if (error) {
    throw error;
  }
  return data?.id ?? null;
}

export async function getContentEntityTypeAndMetadata(
  db: BackendDatabaseClient,
  contentEntityId: string,
): Promise<{ type: string; metadata: CommonJson | null } | null> {
  const { data, error } = await db
    .from("content_entities")
    .select("type, metadata")
    .eq("id", contentEntityId)
    .maybeSingle();
  if (error) {
    throw error;
  }
  return data;
}

export async function getIndexingContentEntity(
  db: BackendDatabaseClient,
  contentEntityId: string,
): Promise<{
  id: string;
  type: string;
  metadata: CommonJson | null;
  lifecycle_status: string | null;
  user_id: string | null;
  external_id: string | null;
} | null> {
  const { data, error } = await db
    .from("content_entities")
    .select("id, type, metadata, lifecycle_status, user_id, external_id")
    .eq("id", contentEntityId)
    .maybeSingle();
  if (error) {
    throw error;
  }
  return data;
}

export async function getRelationshipTargets(
  db: BackendDatabaseClient,
  sourceId: string,
  relationshipType?: "reference",
): Promise<string[]> {
  let query = db
    .from("content_entities_relationships")
    .select("target_id")
    .eq("source_id", sourceId);
  if (relationshipType) {
    query = query.eq("relationship_type", relationshipType);
  }
  const { data, error } = await query;
  if (error) {
    throw error;
  }
  return (data ?? []).flatMap((row) =>
    typeof row.target_id === "string" ? [row.target_id] : [],
  );
}

export async function getRelationshipSources(
  db: BackendDatabaseClient,
  targetId: string,
): Promise<string[]> {
  const { data, error } = await db
    .from("content_entities_relationships")
    .select("source_id")
    .eq("target_id", targetId);
  if (error) {
    throw error;
  }
  return (data ?? []).flatMap((row) =>
    typeof row.source_id === "string" ? [row.source_id] : [],
  );
}

export async function getRelationshipSourcesForTargets(
  db: BackendDatabaseClient,
  targetIds: string[],
): Promise<Array<{ source_id: string | null; target_id: string }>> {
  const { data, error } = await db
    .from("content_entities_relationships")
    .select("source_id, target_id")
    .in("target_id", targetIds);
  if (error) {
    throw error;
  }
  return data ?? [];
}

export async function getRelationshipsInvolvingContentEntity(
  db: BackendDatabaseClient,
  contentEntityId: string,
): Promise<Array<{ source_id: string; target_id: string }>> {
  const { data, error } = await db
    .from("content_entities_relationships")
    .select("source_id, target_id")
    .or(`source_id.eq.${contentEntityId},target_id.eq.${contentEntityId}`);
  if (error) {
    throw error;
  }
  return data ?? [];
}

export async function getFirstRelationshipTarget(
  db: BackendDatabaseClient,
  sourceId: string,
): Promise<string | null> {
  const { data, error } = await db
    .from("content_entities_relationships")
    .select("target_id")
    .eq("source_id", sourceId)
    .limit(1)
    .maybeSingle();
  if (error) {
    throw error;
  }
  return data?.target_id ?? null;
}
