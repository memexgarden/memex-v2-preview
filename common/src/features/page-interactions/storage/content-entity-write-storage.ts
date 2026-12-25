import type { ContentEntity } from "@app/common/features/page-interactions/types";
import { normalizeContentEntityOriginDateFields } from "@app/common/features/core/utils/content/content-entity-origin-date";
import type {
  CommonDataClient,
  CommonJson,
} from "@app/common/features/core/database/database-client-types";
import { cleanObject } from "@app/common/features/core/utils/clean-object";
import { isGloballySharedUserSelector } from "@app/common/features/page-interactions/utils/is-globally-shared-user-selector";
import { isUuidString } from "@app/common/features/core/utils/content/content-id-policy";
import { getNowIso } from "@app/common/features/core/database/database-helpers";
import { SaveInsufficientCreditsError } from "@app/common/features/entitlements/types";
import {
  asRecord,
  normalizeStoredContentEntityTitleFields,
  toCommonJson,
} from "@app/common/features/core/utils/content/content-entity-row-normalization";
import { SHARED_ROOT_CONTENT_TYPES_WITHOUT_USER_ID } from "./content-entity-query-storage";

/** Each write of `content_entities.metadata` that a caller gives as a whole. */
export interface ContentEntityMetadataWrites {
  createContentEntity: typeof createContentEntity;
  updateContentEntity: typeof updateContentEntity;
  updateContentEntityMetadataRecord: typeof updateContentEntityMetadataRecord;
  updateContentEntityMetadataPatch: typeof updateContentEntityMetadataPatch;
  patchContentEntityMediaEntry: typeof patchContentEntityMediaEntry;
}

function toSerializableJsonObject<T extends Record<string, unknown>>(
  value: T,
  context: string,
): T {
  try {
    return JSON.parse(JSON.stringify(value)) as T;
  } catch (error) {
    throw new Error(
      `Failed to serialize ${context} as JSON: ${
        error instanceof Error ? error.message : String(error)
      }`,
      { cause: error },
    );
  }
}

export async function createContentEntity(
  db: CommonDataClient,
  params: {
    id?: string;
    type: ContentEntity["type"];
    externalId?: string | null;
    user_id?: string;
    metadata?: Record<string, unknown>;
    now?: number;
  },
) {
  const payload: {
    id?: string;
    type: ContentEntity["type"];
    external_id?: string | null;
    user_id?: string;
    metadata?: CommonJson;
    lifecycle_status?: string;
    created_at?: string;
    updated_at?: string;
  } = {
    id: params.id,
    type: params.type,
    external_id: params.externalId,
  };

  const isSharedPublicWeb =
    params.type === "web" &&
    params.metadata?.public_web_scope === "shared-public-web";

  const isPersonalWeb =
    params.type === "web" &&
    params.metadata?.public_web_scope === "user-scoped-web";

  if (isPersonalWeb && params.user_id) {
    payload.user_id = params.user_id;
  } else if (
    params.user_id &&
    !isGloballySharedUserSelector({
      type: params.type,
      metadata: params.metadata,
    }) &&
    params.type !== "web" &&
    params.type !== "substack" &&
    !isSharedPublicWeb &&
    !SHARED_ROOT_CONTENT_TYPES_WITHOUT_USER_ID.has(
      params.type as
        | "twitter"
        | "twitterProfile"
        | "linkedin"
        | "linkedinProfile"
        | "linkedinCompany"
        | "substackPublication"
        | "youtubeChannel"
        | "tiktok"
        | "reddit"
        | "subreddit"
        | "youtube"
        | "facebook"
        | "pdf"
        | "book"
        | "audiobook",
    )
  ) {
    payload.user_id = params.user_id;
  }

  if (params.metadata) {
    const { status, ...metadata } = params.metadata;
    if (typeof status === "string") {
      payload.lifecycle_status = status;
    }
    payload.metadata = toCommonJson(
      normalizeContentEntityOriginDateFields(
        normalizeStoredContentEntityTitleFields(params.type, metadata),
      ),
    );
  }

  if (params.now != null) {
    payload.created_at = getNowIso(params.now);
    payload.updated_at = getNowIso(params.now);
  }

  const serializablePayload = toSerializableJsonObject(
    payload,
    `${params.type} content entity payload`,
  );
  const { error } = await db
    .from("content_entities")
    .upsert(serializablePayload);
  if (error) {
    throw error;
  }
  return params.id;
}

export async function getContentEntityOwnershipForSave(
  db: CommonDataClient,
  contentEntityId: string,
): Promise<{
  type: ContentEntity["type"];
  user_id: string | null;
  metadata: unknown;
} | null> {
  const { data, error } = await db
    .from("content_entities")
    .select("type, user_id, metadata")
    .eq("id", contentEntityId)
    .maybeSingle();
  if (error) throw error;
  return data ? { ...data, type: data.type as ContentEntity["type"] } : null;
}

export async function lookupContentEntityIdForSave(
  db: CommonDataClient,
  params: {
    id?: string;
    type?: ContentEntity["type"];
    externalId?: string;
    userId?: string;
  },
): Promise<string | null> {
  let query = db.from("content_entities").select("id");
  if (params.id) query = query.eq("id", params.id);
  if (params.type) query = query.eq("type", params.type);
  if (params.externalId) query = query.eq("external_id", params.externalId);
  if (params.userId) query = query.eq("user_id", params.userId);

  const { data, error } = await query.maybeSingle();
  if (error) throw error;
  return data?.id ?? null;
}

export async function updateContentEntityMetadataRecord(
  db: CommonDataClient,
  params: {
    contentEntityId: string;
    type: ContentEntity["type"];
    previousMetadata: Record<string, unknown>;
    writeKeys: string[];
    metadata: Record<string, unknown>;
    now?: number;
  },
): Promise<void> {
  const { status, ...metadata } = params.metadata;
  await writeContentEntityMetadata(db, {
    ...params,
    metadata: normalizeContentEntityOriginDateFields(
      normalizeStoredContentEntityTitleFields(
        params.type,
        cleanObject(metadata),
      ),
    ),
    status,
  });
}

async function writeContentEntityMetadata(
  db: CommonDataClient,
  params: {
    contentEntityId: string;
    previousMetadata: Record<string, unknown>;
    writeKeys: string[];
    metadata: Record<string, unknown>;
    status: unknown;
    now?: number;
  },
): Promise<void> {
  const { error } = await db.rpc("memex_write_content_entity_metadata", {
    p_content_entity_id: params.contentEntityId,
    p_previous_metadata: toCommonJson(params.previousMetadata),
    p_metadata: toCommonJson(params.metadata),
    p_write_keys: params.writeKeys,
    p_updated_at: getNowIso(params.now),
    ...(typeof params.status === "string" ? { p_status: params.status } : {}),
  });
  if (error) throw error;
}

// `chargeMicros` is the price a backend service worked out for this save.
// Signed-in clients must leave it unset: the RPC prices their saves itself.
export async function createUserLibraryEntry(
  db: CommonDataClient,
  params: {
    user_id: string;
    userLibraryId: string;
    contentEntityId: string;
    now?: number;
    chargeMicros?: number;
  },
): Promise<{ id: string; isNew: boolean }> {
  const nextLibraryId = params.userLibraryId;
  if (!isUuidString(nextLibraryId)) {
    throw new Error(`Invalid user library ID "${nextLibraryId}"`);
  }

  type SaveUserLibraryEntryRpcRow = {
    library_id: string | null;
    is_new: boolean;
    insufficient_usage_balance: boolean;
  };
  const rpcClient = db as typeof db & {
    rpc: (
      fn: string,
      args: Record<string, unknown>,
    ) => Promise<{
      data: SaveUserLibraryEntryRpcRow[] | null;
      error: unknown;
    }>;
  };
  const { data, error } = await rpcClient.rpc("memex_save_user_library_entry", {
    p_user_id: params.user_id,
    p_content_entity_id: params.contentEntityId,
    p_user_library_id: nextLibraryId,
    p_created_at: params.now != null ? getNowIso(params.now) : null,
    ...(params.chargeMicros != null
      ? { p_charge_micros: params.chargeMicros }
      : {}),
  });
  if (error) {
    throw error;
  }

  const result = data?.[0];
  if (!result) {
    throw new Error("Save user library entry RPC returned no data");
  }
  if (result.insufficient_usage_balance) {
    throw new SaveInsufficientCreditsError();
  }
  if (!result.library_id) {
    throw new Error("Save user library entry RPC returned no ID");
  }

  return {
    id: result.library_id,
    isNew: result.is_new === true,
  };
}

export async function updateContentEntity(
  db: CommonDataClient,
  params: {
    userId: string;
    contentEntityId: string;
    data: Record<string, unknown>;
  },
): Promise<void> {
  const { data: entity, error: fetchError } = await db
    .from("content_entities")
    .select("type, metadata")
    .eq("id", params.contentEntityId)
    .maybeSingle();

  if (fetchError) {
    throw new Error(
      `Failed to load content entity ${params.contentEntityId}: ${fetchError.message}`,
    );
  }
  if (!entity) {
    throw new Error(
      `Content entity not found for id ${params.contentEntityId}`,
    );
  }

  const existingMetadata = asRecord(entity.metadata);
  const { status: _legacyStatus, ...metadataWithoutStatus } = existingMetadata;
  const { status, ...data } = params.data;
  const metadata = normalizeContentEntityOriginDateFields(
    normalizeStoredContentEntityTitleFields(
      entity.type as ContentEntity["type"],
      {
        ...metadataWithoutStatus,
        ...data,
      },
    ),
  );

  await writeContentEntityMetadata(db, {
    contentEntityId: params.contentEntityId,
    previousMetadata: existingMetadata,
    writeKeys: Object.keys(data),
    metadata,
    status,
  });
}

export async function getContentEntityMetadataForPatch(
  db: CommonDataClient,
  contentEntityId: string,
): Promise<{
  metadata: CommonJson | null;
  type: ContentEntity["type"];
} | null> {
  const { data, error } = await db
    .from("content_entities")
    .select("metadata, type")
    .eq("id", contentEntityId)
    .maybeSingle();
  if (error) throw error;
  return data
    ? {
        metadata:
          data.metadata &&
          typeof data.metadata === "object" &&
          !Array.isArray(data.metadata)
            ? (toCommonJson(
                Object.fromEntries(
                  Object.entries(data.metadata).filter(
                    ([key]) => key !== "status",
                  ),
                ),
              ) as CommonJson)
            : (data.metadata as CommonJson | null),
        type: data.type as ContentEntity["type"],
      }
    : null;
}

export async function updateContentEntityMetadataPatch(
  db: CommonDataClient,
  params: {
    contentEntityId: string;
    patch: Record<string, unknown>;
  },
): Promise<void> {
  const { status, ...metadataPatch } = params.patch;
  if (status !== undefined && typeof status !== "string") {
    throw new Error("Content entity status must be a string");
  }
  if (typeof status === "string" && !status.trim()) {
    throw new Error("Status cannot be empty");
  }
  if (Object.keys(metadataPatch).length === 0) {
    if (typeof status === "string") {
      await setContentEntityMetadataStatus(db, {
        contentEntityId: params.contentEntityId,
        status,
      });
    }
    return;
  }
  const storage = db as typeof db & {
    rpc(
      fn: "update_content_entity_metadata_preserving_import_progress",
      args: {
        p_content_entity_id: string;
        p_metadata: CommonJson;
      },
    ): Promise<{ error: unknown }>;
  };
  const { error } = await storage.rpc(
    "update_content_entity_metadata_preserving_import_progress",
    {
      p_content_entity_id: params.contentEntityId,
      p_metadata: toCommonJson(metadataPatch),
    },
  );
  if (error) throw error;
  if (typeof status === "string") {
    await setContentEntityMetadataStatus(db, {
      contentEntityId: params.contentEntityId,
      status,
    });
  }
}

export async function patchContentEntityMediaEntry(
  db: CommonDataClient,
  params: {
    contentEntityId: string;
    mediaIndex: number;
    patch: Record<string, unknown>;
  },
): Promise<void> {
  const storage = db as typeof db & {
    rpc(
      fn: "patch_content_entity_media_entry",
      args: {
        p_content_entity_id: string;
        p_media_index: number;
        p_media_patch: CommonJson;
      },
    ): Promise<{ error: unknown }>;
  };
  const { error } = await storage.rpc("patch_content_entity_media_entry", {
    p_content_entity_id: params.contentEntityId,
    p_media_index: params.mediaIndex,
    p_media_patch: toCommonJson(params.patch),
  });
  if (error) throw error;
}

export async function setContentEntityMetadataStatus(
  db: CommonDataClient,
  params: {
    contentEntityId: string;
    status: string;
  },
): Promise<void> {
  const normalizedStatus = params.status.trim();
  if (!normalizedStatus.length) {
    throw new Error("Status cannot be empty");
  }

  const { data: entity, error: fetchError } = await db
    .from("content_entities")
    .select("lifecycle_status")
    .eq("id", params.contentEntityId)
    .maybeSingle();

  if (fetchError) {
    throw fetchError;
  }

  if (!entity) {
    throw new Error(
      `Content entity not found for id ${params.contentEntityId}`,
    );
  }

  if (entity.lifecycle_status === normalizedStatus) {
    return;
  }

  const { error: updateError } = await db
    .from("content_entities")
    .update({
      lifecycle_status: normalizedStatus,
    })
    .eq("id", params.contentEntityId);

  if (updateError) {
    throw updateError;
  }
}

/**
 * The pages that a shared highlight leaves when it moves. A highlight without
 * an owner can be on the page of each account that saved it, and the link does
 * not name its account. So the pages stay while another account has it. The
 * read of the links comes first: a link that comes later is not in the result.
 */
async function getPagesLeftBySharedSelector(
  db: CommonDataClient,
  selectorId: string,
): Promise<string[]> {
  const { data: links, error: linksError } = await db
    .from("content_entities_relationships")
    .select("target_id")
    .eq("source_id", selectorId)
    .eq("relationship_type", "selector");
  if (linksError) throw linksError;
  const { data: savedBy, error: savedByError } = await db
    .from("user_content_entities")
    .select("user_id")
    .eq("content_id", selectorId)
    .limit(2);
  if (savedByError) throw savedByError;
  return savedBy.length > 1 ? [] : links.map((link) => link.target_id);
}

async function hasOwner(
  db: CommonDataClient,
  contentEntityId: string,
): Promise<boolean> {
  const { data, error } = await db
    .from("content_entities")
    .select("user_id")
    .eq("id", contentEntityId)
    .maybeSingle();
  if (error) throw error;
  return data?.user_id != null;
}

export async function upsertContentEntityRelationshipRow(
  db: CommonDataClient,
  params: {
    sourceContentId: string;
    targetContentId: string;
    relationshipType?: "reference" | "reply" | "chunks" | "selector" | null;
    replaceExistingTargets?: boolean;
  },
): Promise<void> {
  const isSharedSelector =
    params.replaceExistingTargets === true &&
    params.relationshipType === "selector" &&
    !(await hasOwner(db, params.sourceContentId));
  const leftPages = isSharedSelector
    ? await getPagesLeftBySharedSelector(db, params.sourceContentId)
    : [];
  if (
    params.replaceExistingTargets &&
    params.relationshipType != null &&
    !isSharedSelector
  ) {
    const { error } = await db.rpc(
      "memex_replace_content_relationship_target",
      {
        p_source_id: params.sourceContentId,
        p_target_id: params.targetContentId,
        p_relationship_type: params.relationshipType,
      },
    );
    if (error) throw error;
    return;
  }

  const { error } = await db.from("content_entities_relationships").upsert(
    {
      source_id: params.sourceContentId,
      target_id: params.targetContentId,
      relationship_type: params.relationshipType ?? null,
    },
    { onConflict: "source_id,target_id,relationship_type" },
  );

  if (error) {
    throw error;
  }

  const oldPages = leftPages.filter((id) => id !== params.targetContentId);
  if (oldPages.length === 0) return;
  const { error: moveError } = await db
    .from("content_entities_relationships")
    .delete()
    .eq("source_id", params.sourceContentId)
    .eq("relationship_type", "selector")
    .in("target_id", oldPages);
  if (moveError) throw moveError;
}
