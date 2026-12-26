import { Effect } from "effect";
import {
  AI_RUNTIME_PROVIDERS,
  type AiRuntimeProvider,
} from "@app/common/features/ai-runtime/types";
import { parseCompatibilityErrorEnvelope } from "@app/common/features/core/utils/instance/memex-compatibility-envelope";
import type { MemexCompatibilityErrorEnvelope } from "@app/common/features/self-hosting/types";
import type { ErrorHandlingServiceInterface } from "@app/common/features/error-handling/services/types";
import { isCloudFunctionReachabilityError } from "@/features/core/utils/is-cloud-outage";

export type FunctionResponseErrorDeps = {
  captureError: ErrorHandlingServiceInterface["captureError"];
  onCompatibilityError?: (
    envelope: MemexCompatibilityErrorEnvelope,
  ) => void | Promise<void>;
};

export type FunctionResponseError = {
  message: string | null;
  errorCode?: string;
  provider?: AiRuntimeProvider;
};

type ErrorBody = {
  message?: unknown;
  error?: unknown;
  details?: unknown;
  msg?: unknown;
  errorCode?: unknown;
  provider?: unknown;
};

/** The error of a JSON body, or null when the body does not say one. */
function readErrorBody(parsed: ErrorBody): FunctionResponseError | null {
  const message =
    [parsed.message, parsed.error, parsed.details, parsed.msg]
      .find(
        (value): value is string =>
          typeof value === "string" && value.trim().length > 0,
      )
      ?.trim() ?? null;
  const errorCode =
    typeof parsed.errorCode === "string" ? parsed.errorCode : undefined;
  if (message === null && errorCode === undefined) return null;
  const provider = (AI_RUNTIME_PROVIDERS as readonly unknown[]).includes(
    parsed.provider,
  )
    ? (parsed.provider as AiRuntimeProvider)
    : undefined;
  return { message, errorCode, provider };
}

/** Reads what a failed response says. It never fails: a body can be broken. */
export function readResponseErrorEffect(
  response: Response,
  deps: FunctionResponseErrorDeps,
): Effect.Effect<FunctionResponseError> {
  const contentType = response.headers.get("content-type")?.toLowerCase() ?? "";
  return Effect.gen(function* () {
    if (contentType.includes("application/json")) {
      const parsed = (yield* Effect.tryPromise({
        try: () => response.clone().json() as Promise<unknown>,
        catch: (error) => error,
      })) as ErrorBody;
      const compatibility = yield* Effect.try({
        try: () => parseCompatibilityErrorEnvelope(parsed),
        catch: (error) => error,
      });
      if (compatibility) {
        yield* Effect.tryPromise({
          try: async () => deps.onCompatibilityError?.(compatibility),
          catch: (error) => error,
        }).pipe(
          Effect.catch((error) =>
            Effect.sync(() =>
              deps.captureError(error, {
                context: "Cloud function compatibility callback failed",
                errorClass: "yellow",
              }),
            ),
          ),
        );
      }
      return yield* Effect.try({
        try: () => readErrorBody(parsed),
        catch: (error) => error,
      });
    }
    return null;
  }).pipe(
    // A body that is not the JSON it says can still have text.
    Effect.orElseSucceed(() => null),
    Effect.flatMap((error) =>
      error
        ? Effect.succeed(error)
        : Effect.tryPromise({
            try: () => response.clone().text(),
            catch: (cause) => cause,
          }).pipe(
            Effect.map((text) => ({
              message: text.trim().slice(0, 500) || null,
            })),
            Effect.orElseSucceed(() => ({ message: null })),
          ),
    ),
  );
}

/** People can read this. The error report has the name of the function. */
export function getFailedRequestMessage(
  { status, statusText }: Response,
  reason: string | null,
): string {
  const failed = `Memex could not complete the request (${`${status} ${statusText}`.trim()})`;
  return reason ? `${failed}: ${reason}` : `${failed}. Try again.`;
}

function isDnsResolutionFailure(responseMessage: string | null): boolean {
  if (!responseMessage) {
    return false;
  }

  const normalizedMessage = responseMessage.toLowerCase();
  return (
    normalizedMessage.includes("name resolution failed") ||
    normalizedMessage.includes("service temporarily unavailable")
  );
}

export function normalizeFunctionInvokeErrorEffect(
  error: unknown,
  deps: FunctionResponseErrorDeps & { isLocalRuntime: () => boolean },
): Effect.Effect<unknown> {
  return Effect.gen(function* () {
    if (!error || typeof error !== "object") return error;
    const { context: response } = error as { context?: unknown };
    if (!(response instanceof Response)) {
      return normalizeReachabilityError(error);
    }

    const { message, errorCode, provider } = yield* readResponseErrorEffect(
      response,
      deps,
    );
    const isLocalOutage =
      response.status === 503 &&
      deps.isLocalRuntime() &&
      isDnsResolutionFailure(message);
    return Object.assign(
      new Error(
        isLocalOutage
          ? getFailedRequestMessage(
              response,
              "Local Memex services are unavailable right now. Restart the local Memex backend and try again.",
            )
          : getFailedRequestMessage(response, message),
        { cause: error },
      ),
      errorCode ? { errorCode } : {},
      provider ? { provider } : {},
    );
  });
}

/** Explains an error of the connection. Another error stays as it is. */
export function normalizeReachabilityError(error: unknown): unknown {
  return isCloudFunctionReachabilityError(error)
    ? new Error(
        "Could not reach Memex. Check your internet connection and try again.",
        { cause: error },
      )
    : error;
}
