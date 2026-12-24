import { Effect, Schedule } from "effect";
import type { EnrichContentOutput } from "@app/common/features/cloud-functions/services/types";
import { attempt } from "./attempt";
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
    createResult = createDeferredEnrichContentResult,
  }: {
    waitForEnrichment?: boolean;
    createResult?: typeof createDeferredEnrichContentResult;
  },
): Promise<EnrichContentResult> {
  const plan = await runBoundaryEffect(prepare);
  if (!("required" in plan)) return plan;
  const { required, background } = plan;
  if (!waitForEnrichment) {
    return runBoundaryEffect(Effect.flatMap(required, background));
  }

  const requiredResult = runBoundaryEffect(required);
  return createResult({
    requiredResult,
    backgroundResult: requiredResult.then(
      (output) => runBoundaryEffect(background(output)),
      () => ({
        success: false,
        updated: false,
        message: "Skipped: the required enrichment failed",
      }),
    ),
  });
}

/**
 * Stores results that cost credits. A new run would pay for them again, so a
 * short loss of the database must not lose them. The write must be repeatable.
 */
export function storePaidResult<A>(
  write: () => PromiseLike<A>,
): Effect.Effect<A, unknown> {
  return attempt(async () => write()).pipe(
    Effect.retry({ times: 2, schedule: Schedule.exponential("500 millis") }),
    Effect.uninterruptible,
  );
}
