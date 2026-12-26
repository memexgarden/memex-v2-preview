import { Effect } from "effect";
import { readDatabase } from "@app/common/features/core/storage/storage-read";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import type { AutoTaggingRuleEntity } from "@app/common/features/page-interactions/types";
import type { PersistedContentEntityType } from "@app/common/features/content-entity-types/types";
import type { AutoTaggingConditionExpression } from "@app/common/features/auto-tagging/types";
import { mapAutoTaggingRuleRowToEntity } from "@app/common/features/page-interactions/utils/auto-tagging-rule-entity";
import type { CommonDataClient } from "@app/common/features/core/database/database-client-types";
import { isUuidString } from "@app/common/features/core/utils/content/content-id-policy";
import { getNowIso } from "@app/common/features/core/database/database-helpers";
import { toCommonJson } from "@app/common/features/core/utils/content/content-entity-row-normalization";
import { getUserId } from "../utils/get-user-id";

export function listRules(
  db: CommonDataClient,
  options: { user_id: string },
): Effect.Effect<AutoTaggingRuleEntity[]> {
  return Effect.gen(function* () {
    const userId = getUserId(options);
    const data = yield* readDatabase(() =>
      db
        .from("user_auto_tagging_rules")
        .select("*")
        .eq("user_id", userId)
        .order("created_at", { ascending: false }),
    );
    return data?.map(mapAutoTaggingRuleRowToEntity) ?? [];
  });
}

export async function getAutoTaggingRules(
  db: CommonDataClient,
  options: { user_id: string; signal?: AbortSignal },
): Promise<AutoTaggingRuleEntity[]> {
  options.signal?.throwIfAborted();
  return runBoundaryEffect(listRules(db, options), { signal: options.signal });
}

export async function getAutoTaggingRulesForTagIds(
  db: CommonDataClient,
  tagIds: string[],
  options: { user_id: string },
): Promise<AutoTaggingRuleEntity[]> {
  const userId = await getUserId(options);
  const validTagIds = [...new Set(tagIds.filter(isUuidString))];
  if (validTagIds.length === 0) {
    return [];
  }

  const { data, error } = await db
    .from("user_auto_tagging_rules")
    .select("*")
    .eq("user_id", userId)
    .order("created_at", { ascending: false });

  if (error) {
    throw error;
  }

  const validTagIdSet = new Set(validTagIds);
  return (
    data
      ?.map((row) => mapAutoTaggingRuleRowToEntity(row))
      .filter(
        (rule) =>
          (rule.tag_id != null && validTagIdSet.has(rule.tag_id)) ||
          rule.add_tag_ids.some((tagId) => validTagIdSet.has(tagId)),
      ) ?? []
  );
}

export async function createAutoTaggingRuleEntity(
  db: CommonDataClient,
  data: {
    id?: string;
    tag_id?: string;
    add_tag_ids?: string[];
    enabled?: boolean;
    text_queries?: string[];
    ai_prompt?: string | null;
    content_types?: PersistedContentEntityType[];
    condition_expression?: AutoTaggingConditionExpression | null;
  },
  userId: string,
  now?: number,
): Promise<{ id: string }> {
  const nowIso = getNowIso(now);
  const addTagIds = [
    ...new Set(
      (data.add_tag_ids ?? (data.tag_id ? [data.tag_id] : []))
        .map((tagId) => tagId.trim())
        .filter((tagId) => tagId.length > 0),
    ),
  ];
  const primaryTagId = data.tag_id ?? addTagIds[0];
  if (!primaryTagId) {
    throw new Error("At least one tag is required for auto-tagging");
  }
  const { data: row, error } = await db
    .from("user_auto_tagging_rules")
    .insert({
      id: data.id,
      tag_id: primaryTagId,
      add_tag_ids: addTagIds.length > 0 ? addTagIds : [primaryTagId],
      user_id: userId,
      enabled: data.enabled ?? false,
      text_queries: data.text_queries ?? [],
      ai_prompt: data.ai_prompt ?? null,
      content_types: data.content_types ?? [],
      condition_expression:
        data.condition_expression == null
          ? null
          : toCommonJson(data.condition_expression),
      created_at: nowIso,
      updated_at: nowIso,
    })
    .select("id")
    .single();

  if (error) {
    throw error;
  }

  return { id: row.id };
}

export async function updateAutoTaggingRuleEntity(
  db: CommonDataClient,
  id: string,
  updates: Partial<
    Pick<
      AutoTaggingRuleEntity,
      | "tag_id"
      | "add_tag_ids"
      | "enabled"
      | "text_queries"
      | "ai_prompt"
      | "content_types"
      | "condition_expression"
    >
  >,
  userId: string,
  now?: number,
): Promise<void> {
  const nextAddTagIds = updates.add_tag_ids
    ? [...new Set(updates.add_tag_ids)]
    : undefined;
  const nextPrimaryTagId = updates.tag_id ?? nextAddTagIds?.[0] ?? undefined;
  const { error } = await db
    .from("user_auto_tagging_rules")
    .update({
      tag_id: nextPrimaryTagId,
      add_tag_ids: nextAddTagIds,
      enabled: updates.enabled,
      text_queries: updates.text_queries,
      ai_prompt: updates.ai_prompt,
      content_types: updates.content_types,
      condition_expression:
        updates.condition_expression === undefined
          ? undefined
          : updates.condition_expression == null
            ? null
            : toCommonJson(updates.condition_expression),
      updated_at: getNowIso(now),
    })
    .eq("id", id)
    .eq("user_id", userId);

  if (error) {
    throw error;
  }
}

export async function deleteAutoTaggingRuleEntity(
  db: CommonDataClient,
  id: string,
  userId: string,
): Promise<void> {
  const { error } = await db
    .from("user_auto_tagging_rules")
    .delete()
    .eq("id", id)
    .eq("user_id", userId);

  if (error) {
    throw error;
  }
}
