import type { GetAutoTaggingBackfillEstimateInput } from "@app/common/features/auto-tagging/types";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import type { AutoTagRuleRow } from "../storage/auto-tagging-storage";
import type { AutoTaggingStorageInterface } from "../storage/types";

export type BackfillSelection = {
  rule: AutoTagRuleRow | null;
  target: GetAutoTaggingBackfillEstimateInput["target"];
  nonSelectorCount: number;
  eligibleCandidates: Array<{
    userLibraryId: string;
    contentEntityId: string;
    contentType: string;
    contentTitle: string;
  }>;
  alreadyTaggedCount: number;
};

export type BackfillClaim = Awaited<
  ReturnType<AutoTaggingStorageInterface["claimBackfillRequests"]>
>[number];

export type CheapConditionEvaluation = boolean | "unknown";

export type BackfillDrainConfig = {
  initialClaimBatchSize: number;
  refillBatchSize: number;
  concurrency: number;
  staleAfterMinutes: number;
};

export function requireUserId(deps: FunctionHandlerDeps): string {
  const userId = deps.userId?.trim();
  if (!userId) {
    throw new Error("Authentication is required");
  }
  return userId;
}

export function clampPositiveInteger(
  value: unknown,
  fallback: number,
  max: number,
): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return fallback;
  }
  return Math.min(Math.max(Math.floor(value), 1), max);
}

export function getBatchId(): string {
  return crypto.randomUUID();
}
