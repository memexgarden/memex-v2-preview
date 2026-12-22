import { runBoundaryEffect } from "~/features/core/handlers/handler-effect";
import type { OpenRouterBillingContext } from "~/features/open-router/types";
import { JevEvaluationLogic } from "~/features/typesafe/logic/jev-evaluation-logic";
import type {
  TypeSafeEvaluateOptions,
  TypeSafeQuestions,
} from "~/features/typesafe/services/types";
import type { JevEvaluation } from "../../typesafe/types";

/** Runs JevEvaluationLogic at a Promise boundary for existing Promise workflows. */
export function createJevBoundary(
  deps: ConstructorParameters<typeof JevEvaluationLogic>[0],
): <const Q extends TypeSafeQuestions>(
  options: TypeSafeEvaluateOptions<Q>,
  billingContext: OpenRouterBillingContext,
) => Promise<JevEvaluation<Q>> {
  const jev = new JevEvaluationLogic(deps);
  return (options, billingContext) =>
    runBoundaryEffect(jev.evaluate(options, billingContext), {
      signal: options.signal,
    });
}
