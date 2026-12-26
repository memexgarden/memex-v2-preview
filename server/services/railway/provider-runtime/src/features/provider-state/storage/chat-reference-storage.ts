import type { SupabaseClient } from "@supabase/supabase-js";
import { Effect } from "effect";
import { attempt } from "../../core/utils/attempt";
import { filterAuthorizedChatRootIds } from "../utils/reference-authorization";
import type { ChatRelationshipsParams, ChatSelectorCandidates } from "../types";

/** One database request. Its error is the expected failure. */
function send<Result extends { error: { message: string } | null }>(
  request: () => PromiseLike<Result>,
): Effect.Effect<Result, unknown> {
  return attempt(async () => {
    const result = await request();
    if (result.error) throw new Error(result.error.message);
    return result;
  });
}

export function finalizeProviderChatRelationships(
  db: SupabaseClient,
  params: ChatRelationshipsParams,
): Effect.Effect<void, unknown> {
  return Effect.gen(function* () {
    const { data: thread } = yield* send(() =>
      db
        .from("content_entities")
        .select("id")
        .eq("id", params.threadId)
        .eq("user_id", params.userId)
        .eq("type", "chatThread")
        .maybeSingle(),
    );
    if (!thread) {
      return yield* Effect.fail(
        new Error("Provider chat thread is not owned by the execution user"),
      );
    }
    const rootIds = yield* getAuthorizedProviderChatRootIds(db, params);
    // Page history uses these links and must not wait for search indexing.
    if (rootIds.length > 0) {
      yield* send(() =>
        db.from("content_entities_relationships").upsert(
          rootIds.map((rootId) => ({
            source_id: params.threadId,
            target_id: rootId,
            relationship_type: "reference" as const,
          })),
          { onConflict: "source_id,target_id,relationship_type" },
        ),
      );
    }
    // A passage the user asked about stays the chat's reference: link the
    // user's own selectors among the run's content.
    const selectorIds = yield* getOwnedProviderChatSelectorIds(db, {
      userId: params.userId,
      candidateIds: params.candidateRootIds,
    });
    if (selectorIds.length > 0) {
      yield* send(() =>
        db.from("content_entities_relationships").upsert(
          selectorIds.map((selectorId) => ({
            source_id: params.threadId,
            target_id: selectorId,
            relationship_type: "selector" as const,
          })),
          { onConflict: "source_id,target_id,relationship_type" },
        ),
      );
    }
  });
}

function getOwnedProviderChatSelectorIds(
  db: SupabaseClient,
  params: ChatSelectorCandidates,
): Effect.Effect<string[], unknown> {
  return Effect.gen(function* () {
    const candidateIds = [
      ...new Set(params.candidateIds.map((id) => id.trim())),
    ].filter(Boolean);
    if (candidateIds.length === 0) return [];
    const [selectors, owned] = yield* Effect.all(
      [
        send(() =>
          db
            .from("content_entities")
            .select("id")
            .eq("type", "selector")
            .in("id", candidateIds),
        ),
        send(() =>
          db
            .from("user_content_entities")
            .select("content_id")
            .eq("user_id", params.userId)
            .in("content_id", candidateIds),
        ),
      ],
      { concurrency: "unbounded" },
    );
    const ownedIds = new Set((owned.data ?? []).map((row) => row.content_id));
    return (selectors.data ?? []).flatMap((row) =>
      ownedIds.has(row.id) ? [row.id] : [],
    );
  });
}

function getAuthorizedProviderChatRootIds(
  db: SupabaseClient,
  params: ChatRelationshipsParams,
): Effect.Effect<string[], unknown> {
  return Effect.gen(function* () {
    const candidateRootIds = [
      ...new Set(
        params.candidateRootIds
          .map((id) => id.trim())
          .filter((id) => id && id !== params.threadId),
      ),
    ];
    if (candidateRootIds.length === 0) return [];
    const [existing, owned, shared] = yield* Effect.all(
      [
        send(() =>
          db
            .from("content_entities")
            .select("id, user_id, type")
            .in("id", candidateRootIds),
        ),
        send(() =>
          db
            .from("user_content_entities")
            .select("content_id")
            .eq("user_id", params.userId)
            .in("content_id", candidateRootIds),
        ),
        send(() =>
          db
            .from("shared_resources")
            .select("id, resource_id, owner_user_id, access_mode")
            .eq("resource_type", "library_entry")
            .in("resource_id", candidateRootIds),
        ),
      ],
      { concurrency: "unbounded" },
    );
    const shares = shared.data ?? [];
    const shareIds = shares.map((share) => share.id);
    const grants = shareIds.length
      ? (yield* send(() =>
          db
            .from("shared_resource_grants")
            .select("shared_resource_id")
            .eq("grantee_user_id", params.userId)
            .is("revoked_at", null)
            .in("shared_resource_id", shareIds),
        )).data
      : [];
    const eligibleRootRows = (existing.data ?? []).filter(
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
        ...(owned.data ?? []).map((row) => row.content_id),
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
      activeGrantedSharedResourceIds: (grants ?? []).map(
        (grant) => grant.shared_resource_id,
      ),
    });
  });
}
