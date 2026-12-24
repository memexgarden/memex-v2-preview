import { Effect } from "effect";
import type { BackendDatabaseClient } from "../../core/database/database";
import { readPostgrestEffect } from "../../core/storage/backend-read-query";
import {
  type RelevanceRubric,
  isAutoTaggingConditionExpression,
  normalizeRelevanceRubric,
} from "@app/common/features/auto-tagging/types";
import { isPersistedContentEntityType } from "@app/common/features/content-entity-types/types";
import {
  toRecord,
  normalizeStringIds,
} from "../utils/auto-tagging-storage-helpers";
import type { AutoTagRuleRow } from "./types";

type StoredRuleRow = {
  id: string;
  user_id: string;
  tag_id: string | null;
  add_tag_ids: string[] | null;
  text_queries: string[] | null;
  ai_prompt: string | null;
  content_types: string[] | null;
  condition_expression: unknown;
};

export function getActiveRules(
  db: BackendDatabaseClient,
  userId: string,
): Effect.Effect<AutoTagRuleRow[], unknown> {
  return Effect.gen(function* () {
    const data = yield* readPostgrestEffect((signal) =>
      db
        .from("user_auto_tagging_rules")
        .select(
          "id, user_id, tag_id, add_tag_ids, text_queries, ai_prompt, content_types, condition_expression",
        )
        .eq("user_id", userId)
        .eq("enabled", true)
        .abortSignal(signal),
    );
    return yield* attachTagNames(db, data ?? []);
  });
}

export function getRulesByIdsForUser(
  db: BackendDatabaseClient,
  params: {
    userId: string;
    ruleIds: string[];
    enabledOnly: boolean;
  },
): Effect.Effect<AutoTagRuleRow[], unknown> {
  return Effect.gen(function* () {
    const ruleIds = normalizeStringIds(params.ruleIds);
    if (ruleIds.length === 0) {
      return [];
    }

    let query = db
      .from("user_auto_tagging_rules")
      .select(
        "id, user_id, tag_id, add_tag_ids, text_queries, ai_prompt, content_types, condition_expression",
      )
      .eq("user_id", params.userId)
      .in("id", ruleIds);

    if (params.enabledOnly) {
      query = query.eq("enabled", true);
    }

    const data = yield* readPostgrestEffect((signal) =>
      query.abortSignal(signal),
    );

    return yield* attachTagNames(db, data ?? []);
  });
}

function attachTagNames(
  db: BackendDatabaseClient,
  rules: StoredRuleRow[],
): Effect.Effect<AutoTagRuleRow[], unknown> {
  return Effect.gen(function* () {
    const tagIds = [
      ...new Set(
        rules.flatMap((row) => [
          ...(row.tag_id ? [row.tag_id] : []),
          ...(Array.isArray(row.add_tag_ids) ? row.add_tag_ids : []),
        ]),
      ),
    ];
    if (tagIds.length === 0) {
      return [];
    }

    const tagRows = yield* readPostgrestEffect((signal) =>
      db
        .from("user_tags")
        .select("id, name")
        .in("id", tagIds)
        .abortSignal(signal),
    );

    const ruleIds = rules.map((rule) => rule.id);
    const artifactRows = yield* readPostgrestEffect((signal) =>
      db
        .from("view_ai_filter_artifacts")
        .select("auto_tagging_rule_id, view_id, ai_filter_id")
        .in("auto_tagging_rule_id", ruleIds)
        .abortSignal(signal),
    );
    const viewIds = [
      ...new Set((artifactRows ?? []).map((artifact) => artifact.view_id)),
    ];
    const viewRows = viewIds.length
      ? yield* readPostgrestEffect((signal) =>
          db
            .from("views")
            .select("id, revision, ai_filters")
            .in("id", viewIds)
            .abortSignal(signal),
        )
      : [];
    return yield* Effect.try({
      try: () =>
        buildRuleRows({
          rules,
          tagRows: tagRows ?? [],
          artifactRows: artifactRows ?? [],
          viewRows: viewRows ?? [],
        }),
      catch: (error) => error,
    });
  });
}

/** Throws for a relevance rubric that is not valid. */
function buildRuleRows(params: {
  rules: StoredRuleRow[];
  tagRows: Array<{ id: string; name: string }>;
  artifactRows: Array<{
    auto_tagging_rule_id: string;
    view_id: string;
    ai_filter_id: string;
  }>;
  viewRows: Array<{ id: string; revision: number; ai_filters: unknown }>;
}): AutoTagRuleRow[] {
  const { rules, tagRows, artifactRows, viewRows } = params;
  const tagNamesById = new Map(tagRows.map((row) => [row.id, row.name]));
  const viewsById = new Map(viewRows.map((view) => [view.id, view]));
  const relevanceByRuleId = new Map<
    string,
    {
      rubric: RelevanceRubric;
      revision: number;
      viewId: string;
      aiFilterId: string;
    }
  >();
  for (const artifact of artifactRows) {
    const view = viewsById.get(artifact.view_id);
    if (!view || !Array.isArray(view.ai_filters)) continue;
    const filter = view.ai_filters
      .map(toRecord)
      .find((value) => value.id === artifact.ai_filter_id);
    if (!filter?.relevanceRubric) continue;
    relevanceByRuleId.set(artifact.auto_tagging_rule_id, {
      rubric: normalizeRelevanceRubric(filter.relevanceRubric),
      revision:
        typeof filter.relevanceRevision === "number" &&
        Number.isSafeInteger(filter.relevanceRevision) &&
        filter.relevanceRevision > 0
          ? filter.relevanceRevision
          : view.revision,
      viewId: artifact.view_id,
      aiFilterId: artifact.ai_filter_id,
    });
  }

  return rules.flatMap((row) => {
    // A rule without a tag is off; it has nothing to add.
    if (row.tag_id == null) return [];
    const tagName = tagNamesById.get(row.tag_id);
    const addTagIds = Array.isArray(row.add_tag_ids) ? row.add_tag_ids : [];
    const resolvedAddTagIds = addTagIds.length > 0 ? addTagIds : [row.tag_id];
    const addTagNames = resolvedAddTagIds
      .map((tagId) => tagNamesById.get(tagId))
      .filter((name): name is string => typeof name === "string");
    if (!tagName || addTagNames.length === 0) {
      return [];
    }
    const relevance = relevanceByRuleId.get(row.id);
    return [
      {
        id: row.id,
        user_id: row.user_id,
        tag_id: row.tag_id,
        tag_name: tagName,
        add_tag_ids: resolvedAddTagIds,
        add_tag_names: addTagNames,
        text_queries: Array.isArray(row.text_queries) ? row.text_queries : [],
        ai_prompt: row.ai_prompt ?? null,
        content_types: Array.isArray(row.content_types)
          ? row.content_types.filter(isPersistedContentEntityType)
          : [],
        condition_expression: isAutoTaggingConditionExpression(
          row.condition_expression,
        )
          ? row.condition_expression
          : null,
        relevance_rubric: relevance?.rubric ?? null,
        classification_revision: relevance?.revision ?? null,
        relevance_view_id: relevance?.viewId ?? null,
        relevance_ai_filter_id: relevance?.aiFilterId ?? null,
      },
    ];
  });
}
