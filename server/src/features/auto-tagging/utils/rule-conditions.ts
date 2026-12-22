import type {
  AutoTaggingAiPromptApplyTo,
  AutoTaggingConditionExpression,
} from "@app/common/features/auto-tagging/types";
import type { PersistedContentEntityType } from "@app/common/features/page-interactions/content-entity-types";
import type {
  AutoTagContentContext,
  AutoTagRuleRow,
} from "../storage/auto-tagging-storage";
import { matchesKeyword } from "./keyword-match";

export function ruleAllowsContentType(
  rule: AutoTagRuleRow,
  contentType: string,
): boolean {
  return (
    rule.content_types.length === 0 ||
    rule.content_types.includes(contentType as PersistedContentEntityType)
  );
}

export function legacyRuleToConditionExpression(
  rule: AutoTagRuleRow,
): AutoTaggingConditionExpression | null {
  const contentTypeConditions: AutoTaggingConditionExpression[] =
    rule.content_types.map((contentType) => ({
      type: "contentType" as const,
      contentType,
    }));
  const matchConditions: AutoTaggingConditionExpression[] = [
    ...normalizeRuleTextQueries(rule).map((text) => ({
      type: "keyword" as const,
      text,
    })),
    ...(rule.ai_prompt?.trim()
      ? [{ type: "aiPrompt" as const, prompt: rule.ai_prompt.trim() }]
      : []),
  ];
  const matchExpression =
    matchConditions.length === 0
      ? null
      : matchConditions.length === 1
        ? matchConditions[0]
        : ({
            type: "group",
            operator: "OR",
            children: matchConditions,
          } satisfies AutoTaggingConditionExpression);
  const conditions: AutoTaggingConditionExpression[] = [
    ...(contentTypeConditions.length > 1
      ? [
          {
            type: "group",
            operator: "OR",
            children: contentTypeConditions,
          } satisfies AutoTaggingConditionExpression,
        ]
      : contentTypeConditions),
    ...(matchExpression ? [matchExpression] : []),
  ];

  if (conditions.length === 0) {
    return null;
  }
  return conditions.length === 1
    ? conditions[0]
    : { type: "group", operator: "AND", children: conditions };
}

function normalizeRuleTextQueries(rule: AutoTagRuleRow): string[] {
  return rule.text_queries
    .flatMap((entry) => entry.split(","))
    .map((entry) => entry.trim().toLowerCase())
    .filter((entry) => entry.length > 0);
}

type ConditionEvaluation = boolean | "needs-ai";

export type AiPromptTask = {
  taskId: string;
  ruleId: string;
  tagName: string;
  prompt: string;
  applyTo: AutoTaggingAiPromptApplyTo;
  relevanceRubric: AutoTagRuleRow["relevance_rubric"];
};

function buildAiPromptTaskId(params: { ruleId: string; path: string }): string {
  return `${params.ruleId}:${params.path}`;
}

export function collectAiPromptTasks(params: {
  rule: AutoTagRuleRow;
  expression: AutoTaggingConditionExpression | null | undefined;
}): AiPromptTask[] {
  const tasks: AiPromptTask[] = [];
  const visit = (node: AutoTaggingConditionExpression, path: string): void => {
    if (node.type === "aiPrompt") {
      const prompt = node.prompt.trim();
      if (prompt.length > 0) {
        tasks.push({
          taskId: buildAiPromptTaskId({
            ruleId: params.rule.id,
            path,
          }),
          ruleId: params.rule.id,
          tagName: params.rule.add_tag_names.join(", "),
          prompt,
          applyTo: "fullContent",
          relevanceRubric: params.rule.relevance_rubric,
        });
      }
      return;
    }
    if (node.type === "not") {
      visit(node.child, `${path}.not`);
      return;
    }
    if (node.type === "group") {
      node.children.forEach((child, index) => visit(child, `${path}.${index}`));
    }
  };

  if (params.expression) {
    visit(params.expression, "root");
  }

  return tasks;
}

export function evaluateConditionExpression(params: {
  expression: AutoTaggingConditionExpression | null;
  context: AutoTagContentContext;
  fullMatchText: string;
  tagIds: Set<string>;
  aiMatchedTaskIds?: Set<string>;
  ruleId: string;
  path?: string;
}): ConditionEvaluation {
  const expression = params.expression;
  const path = params.path ?? "root";
  if (!expression) {
    return true;
  }

  if (expression.type === "contentType") {
    return params.context.contentType === expression.contentType;
  }
  if (expression.type === "tag") {
    return params.tagIds.has(expression.tagId);
  }
  if (expression.type === "keyword") {
    return matchesKeyword(params.fullMatchText, expression.text);
  }
  if (expression.type === "aiPrompt") {
    if (!expression.prompt.trim()) {
      return true;
    }
    return params.aiMatchedTaskIds
      ? params.aiMatchedTaskIds.has(
          buildAiPromptTaskId({ ruleId: params.ruleId, path }),
        )
      : "needs-ai";
  }
  if (expression.type === "not") {
    const child = evaluateConditionExpression({
      ...params,
      expression: expression.child,
      path: `${path}.not`,
    });
    return child === "needs-ai" ? "needs-ai" : !child;
  }

  const children = expression.children.map((child, index) =>
    evaluateConditionExpression({
      ...params,
      expression: child,
      path: `${path}.${index}`,
    }),
  );
  if (expression.operator === "AND") {
    if (children.some((child) => child === false)) {
      return false;
    }
    return children.some((child) => child === "needs-ai") ? "needs-ai" : true;
  }

  if (children.some((child) => child === true)) {
    return true;
  }
  return children.some((child) => child === "needs-ai") ? "needs-ai" : false;
}
