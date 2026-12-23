import type {
  OpenRouterServiceInterface,
  OpenRouterBillingContext,
} from "../open-router/types";
import type {
  TypeSafeServiceInterface,
  TypeSafeQuestions,
  TypeSafeEvaluateOptions,
  TypeSafeEvaluation,
} from "./services/types";
import type { BackendSentryServiceInterface } from "../error-handling/types";
import type { Effect } from "effect";

export const OPENROUTER_JEV_MODEL = "~typesafe/jev-latest";
export const DEFAULT_TYPESAFE_MODEL = "jev-latest";

export interface JevEvaluationLogicDeps {
  openRouter: OpenRouterServiceInterface;
  typeSafe: TypeSafeServiceInterface;
  backendSentry: BackendSentryServiceInterface;
}

export interface JevEvaluationLogicInterface {
  hasApiKey(): boolean;
  forBillingContext(
    billingContext: OpenRouterBillingContext,
  ): JevBillingEvaluator;
  evaluate<const Q extends TypeSafeQuestions>(
    options: TypeSafeEvaluateOptions<Q>,
    billingContext: OpenRouterBillingContext,
  ): Effect.Effect<JevEvaluation<Q>, unknown>;
}

export type JevBillingEvaluator = {
  hasApiKey(): boolean;
  evaluate<const Q extends TypeSafeQuestions>(
    options: TypeSafeEvaluateOptions<Q>,
  ): Effect.Effect<JevEvaluation<Q>, unknown>;
};

export type JevEvaluation<Q extends TypeSafeQuestions> =
  TypeSafeEvaluation<Q> & { source: "openrouter" | "typesafe" };
