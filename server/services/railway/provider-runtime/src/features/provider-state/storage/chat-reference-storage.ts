import type { SupabaseClient } from "@supabase/supabase-js";
import type { Effect } from "effect";
import { attempt } from "../../core/utils/attempt";
import { filterAuthorizedChatRootIds } from "../utils/reference-authorization";
import type { ChatRelationshipsParams, ChatSelectorCandidates } from "../types";

export function finalizeProviderChatRelationships(
  db: SupabaseClient,
  params: ChatRelationshipsParams,
): Effect.Effect<void, unknown> {
  return attempt(async () => {
    const { data: thread, error: threadError } = await db
      .from("content_entities")
      .select("id")
      .eq("id", params.threadId)
      .eq("user_id", params.userId)
      .eq("type", "chatThread")
      .maybeSingle();
    if (threadError) throw new Error(threadError.message);
    if (!thread) {
      throw new Error(
        "Provider chat thread is not owned by the execution user",
      );
    }
    const rootIds = await getAuthorizedProviderChatRootIds(db, params);
    // Page history uses these links and must not wait for search indexing.
    if (rootIds.length > 0) {
      const { error } = await db.from("content_entities_relationships").upsert(
        rootIds.map((rootId) => ({
          source_id: params.threadId,
          target_id: rootId,
          relationship_type: "reference" as const,
        })),
        { onConflict: "source_id,target_id,relationship_type" },
      );
      if (error) throw new Error(error.message);
    }
    // A passage the user asked about stays the chat's reference: link the
    // user's own selectors among the run's content.
    const selectorIds = await getOwnedProviderChatSelectorIds(db, {
      userId: params.userId,
      candidateIds: params.candidateRootIds,
    });
    if (selectorIds.length > 0) {
      const { error } = await db.from("content_entities_relationships").upsert(
        selectorIds.map((selectorId) => ({
          source_id: params.threadId,
          target_id: selectorId,
          relationship_type: "selector" as const,
        })),
        { onConflict: "source_id,target_id,relationship_type" },
      );
      if (error) throw new Error(error.message);
    }
  });
}

async function getOwnedProviderChatSelectorIds(
  db: SupabaseClient,
  params: ChatSelectorCandidates,
): Promise<string[]> {
  const candidateIds = [
    ...new Set(params.candidateIds.map((id) => id.trim())),
  ].filter(Boolean);
  if (candidateIds.length === 0) return [];
  const [selectorsResult, ownedResult] = await Promise.all([
    db
      .from("content_entities")
      .select("id")
      .eq("type", "selector")
      .in("id", candidateIds),
    db
      .from("user_content_entities")
      .select("content_id")
      .eq("user_id", params.userId)
      .in("content_id", candidateIds),
  ]);
  if (selectorsResult.error) throw new Error(selectorsResult.error.message);
  if (ownedResult.error) throw new Error(ownedResult.error.message);
  const ownedIds = new Set(
    (ownedResult.data ?? []).map((row) => row.content_id),
  );
  return (selectorsResult.data ?? []).flatMap((row) =>
    ownedIds.has(row.id) ? [row.id] : [],
  );
}

async function getAuthorizedProviderChatRootIds(
  db: SupabaseClient,
  params: ChatRelationshipsParams,
): Promise<string[]> {
  const candidateRootIds = [
    ...new Set(
      params.candidateRootIds
        .map((id) => id.trim())
        .filter((id) => id && id !== params.threadId),
    ),
  ];
  if (candidateRootIds.length === 0) return [];
  const [existingResult, ownedResult, sharesResult] = await Promise.all([
    db
      .from("content_entities")
      .select("id, user_id, type")
      .in("id", candidateRootIds),
    db
      .from("user_content_entities")
      .select("content_id")
      .eq("user_id", params.userId)
      .in("content_id", candidateRootIds),
    db
      .from("shared_resources")
      .select("id, resource_id, owner_user_id, access_mode")
      .eq("resource_type", "library_entry")
      .in("resource_id", candidateRootIds),
  ]);
  if (existingResult.error) throw new Error(existingResult.error.message);
  if (ownedResult.error) throw new Error(ownedResult.error.message);
  if (sharesResult.error) throw new Error(sharesResult.error.message);
  const shares = sharesResult.data ?? [];
  const shareIds = shares.map((share) => share.id);
  const grantsResult = shareIds.length
    ? await db
        .from("shared_resource_grants")
        .select("shared_resource_id")
        .eq("grantee_user_id", params.userId)
        .is("revoked_at", null)
        .in("shared_resource_id", shareIds)
    : { data: [], error: null };
  if (grantsResult.error) throw new Error(grantsResult.error.message);
  const eligibleRootRows = (existingResult.data ?? []).filter(
    (row) => row.type !== "selector" && row.type !== "annotation",
  );
  return filterAuthorizedChatRootIds({
    userId: params.userId,
    threadId: params.threadId,
    candidateRootIds,
    existingRootIds: eligibleRootRows.map((row) => row.id),
    ownedRootIds: [
      ...eligibleRootRows.flatMap((row) =>
        row.user_id === params.userId ? [row.id] : [],
      ),
      ...(ownedResult.data ?? []).map((row) => row.content_id),
    ],
    sharedResources: shares.flatMap((share) =>
      share.resource_id
        ? [
            {
              id: share.id,
              resourceId: share.resource_id,
              ownerUserId: share.owner_user_id,
              accessMode: share.access_mode,
            },
          ]
        : [],
    ),
    activeGrantedSharedResourceIds: (grantsResult.data ?? []).map(
      (grant) => grant.shared_resource_id,
    ),
  });
}
