import type { AutoTaggingConditionExpression } from "@app/common/features/auto-tagging/types";

export function collectAutoTaggingAiPrompts(
  expression: AutoTaggingConditionExpression | null,
): string[] {
  if (!expression) return [];
  if (expression.type === "aiPrompt") return [expression.prompt];
  if (expression.type === "group") {
    return expression.children.flatMap(collectAutoTaggingAiPrompts);
  }
  if (expression.type === "not") {
    return collectAutoTaggingAiPrompts(expression.child);
  }
  return [];
}
