import type {
  AutoTaggingRuleEntity,
  TagEntity,
} from "@app/common/features/page-interactions/types";
import {
  collectRuleConditions,
  findIncompleteRuleCondition,
  type RuleConditionKind,
  type RuleExpression,
} from "@/features/core/ui/components/rules-designer/expression";
import { collectAutoTaggingAiPrompts } from "@/features/auto-tagging/utils/primary-prompt";
import { FolderIcon, HeartIcon } from "@/features/icons/ui";
import type {
  AutoTaggingManagerState,
  AutoTaggingSaveMenuItem,
} from "./auto-tagging-manager-state";
import { rulesToAutoTagging } from "./rule-expression-conversion";

export const MISSING_TAG_ENABLE_MESSAGE =
  "This rule lost its tag. Choose a tag for it before you switch it on.";

export function formatItemCount(count: number): string {
  return `${count} ${count === 1 ? "item" : "items"}`;
}

export function normalizeErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "Something went wrong";
}

/**
 * The rule's tags that still exist. A rule can keep ids of deleted tags,
 * which show no pill and must not count as a selected tag.
 */
export function getExistingAddTagIds(
  state: Pick<AutoTaggingManagerState, "addTagIds" | "tags">,
): string[] {
  return [...new Set(state.addTagIds)].filter((tagId) =>
    state.tags.some((tag) => tag.id === tagId),
  );
}

export const AUTO_TAGGING_RULE_KINDS: RuleConditionKind[] = [
  "ai",
  "keyword",
  "contentType",
];

export function upsertLocalTag(tags: TagEntity[], tag: TagEntity): TagEntity[] {
  const existingIndex = tags.findIndex((candidate) => candidate.id === tag.id);
  if (existingIndex >= 0) {
    return tags.map((candidate, index) =>
      index === existingIndex ? tag : candidate,
    );
  }
  return [...tags, tag].sort((a, b) => a.name.localeCompare(b.name));
}

export function filterSelectableTags(tags: TagEntity[]): TagEntity[] {
  return tags
    .filter((tag) => tag.special_type == null && tag.hidden !== true)
    .sort((a, b) => a.name.localeCompare(b.name));
}

export function getCurrentAiPromptCharacterCount(
  rulesExpression: RuleExpression | null,
): number {
  return collectRuleConditions(rulesExpression).reduce(
    (total, condition) =>
      total + (condition.type === "ai" ? condition.prompt.length : 0),
    0,
  );
}

export function getTotalAiPromptCharacterCount(
  rules: AutoTaggingRuleEntity[],
  editingRuleId: string | null,
  rulesExpression: RuleExpression | null,
): number {
  return (
    rules
      .filter((rule) => rule.id !== editingRuleId)
      .reduce((total, rule) => total + (rule.ai_prompt?.length ?? 0), 0) +
    getCurrentAiPromptCharacterCount(rulesExpression)
  );
}

export function doesRuleUseAi(rulesExpression: RuleExpression | null): boolean {
  return collectRuleConditions(rulesExpression).some(
    (condition) =>
      condition.type === "ai" && condition.prompt.trim().length > 0,
  );
}

/** Whether the draft has an AI condition, also one without a prompt. */
export function hasAiCondition(
  rulesExpression: RuleExpression | null,
): boolean {
  return collectRuleConditions(rulesExpression).some(
    (condition) => condition.type === "ai",
  );
}

export function toggleTagId(tagIds: string[], tagId: string): string[] {
  const selected = new Set(tagIds);
  if (selected.has(tagId)) {
    selected.delete(tagId);
  } else {
    selected.add(tagId);
  }
  return [...selected];
}

/** Why the draft rule cannot be saved, or null. */
export function getRuleDraftError(
  draft: Pick<AutoTaggingManagerState, "rulesExpression" | "rulesTextError">,
  addTagIds: string[],
): string | null {
  if (addTagIds.length === 0) return "Choose at least one tag to add.";
  return draft.rulesTextError
    ? "Fix the rule text before saving."
    : findIncompleteRuleCondition(draft.rulesExpression);
}

/** The draft rule as the write input that a create or an update sends. */
export function buildAutoTaggingRuleData(
  draft: Pick<AutoTaggingManagerState, "rulesExpression" | "enabled">,
  addTagIds: string[],
) {
  const conditionExpression = rulesToAutoTagging(draft.rulesExpression);
  const ruleConditions = collectRuleConditions(draft.rulesExpression);
  return {
    tag_id: addTagIds[0],
    add_tag_ids: addTagIds,
    enabled: draft.enabled,
    text_queries: ruleConditions.flatMap((condition) =>
      condition.type === "keyword" && condition.text.trim()
        ? [condition.text.trim()]
        : [],
    ),
    ai_prompt:
      collectAutoTaggingAiPrompts(conditionExpression).join("\n\n") || null,
    content_types: [
      ...new Set(
        ruleConditions.flatMap((condition) =>
          condition.type === "contentType" ? [condition.contentType] : [],
        ),
      ),
    ],
    condition_expression: conditionExpression,
  };
}

export function buildSaveMenuItems(
  state: Pick<
    AutoTaggingManagerState,
    "fullLibraryScanCount" | "fullLibraryScanCountState"
  >,
  actions: { onFutureSaves: () => void; onFullLibrary: () => void },
): AutoTaggingSaveMenuItem[] {
  return [
    {
      id: "future-saves",
      label: "Only future saves",
      icon: HeartIcon,
      onClick: actions.onFutureSaves,
    },
    {
      id: "full-library",
      label: "Apply to full library",
      icon: FolderIcon,
      disabled:
        state.fullLibraryScanCountState !== "ready" ||
        state.fullLibraryScanCount === 0,
      onClick: actions.onFullLibrary,
    },
  ];
}

export function getSaveMenuReference(
  referenceRect: DOMRect | null,
): { getBoundingClientRect: () => DOMRect } | null {
  return referenceRect ? { getBoundingClientRect: () => referenceRect } : null;
}
