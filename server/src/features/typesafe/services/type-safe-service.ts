import { Effect } from "effect";
import { attempt, attemptSync } from "../../core/utils/attempt";
import { runFetchEffect } from "../../core/utils/run-fetch-effect";
import type {
  TypeSafeEvaluateOptions,
  TypeSafeEvaluation,
  TypeSafeQuestions,
  TypeSafeServiceInterface,
} from "./types";
import {
  parseTypeSafeResponse,
  typeSafeRequestSchema,
} from "./evaluation/types";
import { DEFAULT_TYPESAFE_MODEL } from "../types";

import { TypeSafeApiError } from "../utils/type-safe-api-error";

const EVALUATION_URL = "https://api.typesafe.ai/v1/systemone";

export interface TypeSafeServiceConfig {
  apiKey: string;
  model?: string;
  requestTimeoutMs?: number;
  /** Includes the initial request. Set to 1 to disable retries. */
  maxAttempts?: number;
  fetch?: typeof globalThis.fetch;
  onRetry?: (error: TypeSafeApiError, attempt: number) => void;
}

function positiveInteger(value: number, name: string): number {
  if (!Number.isSafeInteger(value) || value < 1 || value > 2_147_483_647) {
    throw new Error(`TypeSafe ${name} must be a positive integer`);
  }
  return value;
}

function retryAfterMs(value: string | null): number | undefined {
  if (!value?.trim()) {
    return undefined;
  }
  const seconds = Number(value);
  const delay = Number.isFinite(seconds)
    ? seconds * 1000
    : Date.parse(value) - Date.now();
  return Number.isFinite(delay) ? Math.max(0, delay) : undefined;
}

/** Thin transport for https://docs.typesafe.ai/api; callers own decision policy. */
export class TypeSafeService implements TypeSafeServiceInterface {
  private readonly fetch: typeof globalThis.fetch;

  constructor(private readonly deps: TypeSafeServiceConfig) {
    this.fetch = deps.fetch ?? globalThis.fetch.bind(globalThis);
  }

  hasApiKey(): boolean {
    return this.deps.apiKey.trim().length > 0;
  }

  async evaluate<const Q extends TypeSafeQuestions>(
    options: TypeSafeEvaluateOptions<Q>,
  ): Promise<TypeSafeEvaluation<Q>> {
    if (!this.hasApiKey()) {
      throw new Error("Missing TYPESAFE_API_KEY");
    }
    options.signal?.throwIfAborted();
    const request = typeSafeRequestSchema.safeParse({
      state: options.state,
      model: options.model ?? this.deps.model ?? DEFAULT_TYPESAFE_MODEL,
      questions: options.questions,
    });
    if (!request.success) {
      throw new Error("Invalid TypeSafe state, model, or questions");
    }
    const timeoutMs = positiveInteger(
      options.timeoutMs ?? this.deps.requestTimeoutMs ?? 30_000,
      "timeoutMs",
    );
    const maxAttempts = positiveInteger(
      this.deps.maxAttempts ?? 3,
      "maxAttempts",
    );
    // Serialize once and use the same snapshot for every retry and validation.
    const body = JSON.stringify(request.data);
    const deadline = Date.now() + timeoutMs;
    const send = Effect.gen({ self: this }, function* () {
      const response = yield* Effect.tryPromise({
        try: (signal) =>
          this.fetch(EVALUATION_URL, {
            method: "POST",
            headers: {
              Authorization: `Bearer ${this.deps.apiKey.trim()}`,
              "Content-Type": "application/json",
            },
            body,
            signal,
            redirect: "error",
          }),
        catch: (error) => error,
      });
      if (response.ok) {
        const payload = yield* attempt((): Promise<unknown> => response.json());
        return yield* attemptSync(
          () =>
            parseTypeSafeResponse(
              payload,
              request.data.questions,
            ) as TypeSafeEvaluation<Q>,
        );
      }
      // Do not retain provider error bodies: they may echo input content.
      yield* attempt(() => response.body?.cancel() ?? Promise.resolve());
      return yield* Effect.fail(
        new TypeSafeApiError(
          response.status,
          retryAfterMs(response.headers.get("Retry-After")),
        ),
      );
    });
    const sendAttempt = (
      attemptNumber: number,
    ): Effect.Effect<TypeSafeEvaluation<Q>, unknown> =>
      send.pipe(
        Effect.catch((error) => {
          if (
            !(error instanceof TypeSafeApiError) ||
            ![429, 529].includes(error.status) ||
            attemptNumber === maxAttempts
          ) {
            return Effect.fail(error);
          }
          const backoff = Math.min(500 * 2 ** (attemptNumber - 1), 5_000);
          const delay = Math.max(
            error.retryAfterMs ?? 0,
            backoff + Math.random() * 250,
          );
          if (delay >= deadline - Date.now()) {
            return Effect.fail(error);
          }
          this.deps.onRetry?.(error, attemptNumber);
          return Effect.delay(sendAttempt(attemptNumber + 1), delay);
        }),
      );

    return runFetchEffect(
      sendAttempt(1).pipe(
        Effect.timeoutOrElse({
          duration: timeoutMs,
          orElse: () =>
            Effect.fail(
              new Error(`TypeSafe evaluation timed out after ${timeoutMs}ms`),
            ),
        }),
      ),
      EVALUATION_URL,
      { signal: options.signal },
    );
  }
}
