import type { AutoTagClassificationResult } from "../types";

export type AutoTagDecision = Pick<
  AutoTagClassificationResult[number],
  "confidence" | "reason"
>;
export function mergeTagDecision(params: {
  tagDecisionById: Map<string, AutoTagDecision>;
  tagIds: string[];
  decision: AutoTagDecision | undefined;
}): void {
  if (params.decision == null) {
    return;
  }

  for (const tagId of params.tagIds) {
    const existing = params.tagDecisionById.get(tagId);
    if (existing == null || params.decision.confidence > existing.confidence) {
      params.tagDecisionById.set(tagId, params.decision);
    }
  }
}
