import { Effect } from "effect";
import type { EnrichContentOutput } from "@app/common/features/cloud-functions/services/types";
import { runBoundaryEffect } from "./boundary-effect";

type RecoverableEnrichContentError = {
  stage: string;
  message: string;
};

export type RecoverableEnrichContentOutput = EnrichContentOutput & {
  recoverableError?: RecoverableEnrichContentError;
};

export type DeferredEnrichContentResult = {
  requiredResult: Promise<EnrichContentOutput> | EnrichContentOutput;
  backgroundResult?: Promise<EnrichContentOutput> | EnrichContentOutput;
};

/** A stop ends the open paid requests of an enricher. */
export type EnrichmentStopOptions = { signal?: AbortSignal };

export type EnrichContentResult =
  EnrichContentOutput | DeferredEnrichContentResult;

export function createDeferredEnrichContentResult(params: {
  requiredResult: Promise<EnrichContentOutput> | EnrichContentOutput;
  backgroundResult?: Promise<EnrichContentOutput> | EnrichContentOutput;
}): DeferredEnrichContentResult {
  return {
    requiredResult: params.requiredResult,
    backgroundResult: params.backgroundResult,
  };
}

/** The work of an enricher after it has its results. */
export type EnrichmentPlan = {
  /** Stores what the caller waits for. */
  required: Effect.Effect<EnrichContentOutput, unknown>;
  /** Runs after a successful required part, with its output. */
  background: (
    output: EnrichContentOutput,
  ) => Effect.Effect<EnrichContentOutput, unknown>;
};

/**
 * Runs an enricher for a caller that takes Promises. A failed required part
 * fails only `requiredResult`, so the caller reports it one time.
 */
export async function runEnrichment(
  prepare: Effect.Effect<EnrichContentOutput | EnrichmentPlan, unknown>,
  {
    waitForEnrichment,
    signal,
    createResult = createDeferredEnrichContentResult,
  }: {
    waitForEnrichment?: boolean;
    signal?: AbortSignal;
    createResult?: typeof createDeferredEnrichContentResult;
  },
): Promise<EnrichContentResult> {
  const plan = await runBoundaryEffect(prepare, { signal });
  if (!("required" in plan)) return plan;
  const { required, background } = plan;
  if (!waitForEnrichment) {
    return runBoundaryEffect(Effect.flatMap(required, background), { signal });
  }

  const requiredResult = runBoundaryEffect(required, { signal });
  return createResult({
    requiredResult,
    backgroundResult: requiredResult.then(
      (output) => runBoundaryEffect(background(output), { signal }),
      () => ({
        success: false,
        updated: false,
        message: "Skipped: the required enrichment failed",
      }),
    ),
  });
}
