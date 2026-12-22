import type { CloudFunctionName } from "@app/common/features/cloud-functions/services/types";
import {
  AI_RUNTIME_PROVIDERS,
  type AiRuntimeProvider,
} from "@app/common/features/ai-runtime/types";
import { parseCompatibilityErrorEnvelope } from "@app/common/features/core/utils/instance/memex-compatibility-envelope";
import type { MemexCompatibilityErrorEnvelope } from "@app/common/features/self-hosting/types";
import type { ErrorHandlingServiceInterface } from "@app/common/features/error-handling/services/types";
import { isCloudFunctionReachabilityError } from "./cloud-function-errors";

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

export async function extractErrorMessageFromResponse(
  response: Response,
  deps: FunctionResponseErrorDeps,
): Promise<FunctionResponseError> {
  const contentType = response.headers.get("content-type")?.toLowerCase() ?? "";
  const trimmed = (value: string) => value.trim();

  try {
    if (contentType.includes("application/json")) {
      const parsed = (await response.clone().json()) as {
        message?: unknown;
        error?: unknown;
        details?: unknown;
        msg?: unknown;
        errorCode?: unknown;
        provider?: unknown;
      };
      const compatibility = parseCompatibilityErrorEnvelope(parsed);
      if (compatibility) {
        try {
          await deps.onCompatibilityError?.(compatibility);
        } catch (error) {
          deps.captureError(error, {
            context: "Cloud function compatibility callback failed",
            errorClass: "yellow",
          });
        }
      }
      const candidate = [
        parsed.message,
        parsed.error,
        parsed.details,
        parsed.msg,
      ]
        .filter(
          (value): value is string =>
            typeof value === "string" && value.trim().length > 0,
        )
        .map(trimmed)[0];
      const provider = (AI_RUNTIME_PROVIDERS as readonly unknown[]).includes(
        parsed.provider,
      )
        ? (parsed.provider as AiRuntimeProvider)
        : undefined;
      if (candidate) {
        return {
          message: candidate,
          errorCode:
            typeof parsed.errorCode === "string" ? parsed.errorCode : undefined,
          provider,
        };
      }

      if (typeof parsed.errorCode === "string") {
        return {
          message: null,
          errorCode: parsed.errorCode,
          provider,
        };
      }
    }
  } catch {
    // no-op: fall back to raw text body
  }

  try {
    const bodyText = (await response.clone().text()).trim();
    if (bodyText.length > 0) {
      return { message: bodyText.slice(0, 500) };
    }
  } catch {
    // no-op
  }

  return { message: null };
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

export async function normalizeFunctionInvokeError<
  Name extends CloudFunctionName,
>(
  error: unknown,
  functionName: Name,
  deps: FunctionResponseErrorDeps & { isLocalRuntime: () => boolean },
): Promise<unknown> {
  if (!error || typeof error !== "object") {
    return error;
  }

  const errorObj = error as {
    context?: unknown;
    message?: unknown;
  };
  const response =
    errorObj.context instanceof Response ? errorObj.context : null;

  if (!response) {
    if (isCloudFunctionReachabilityError(error)) {
      const normalizedError = new Error(
        `[CloudFunctionsService] ${String(
          functionName,
        )} could not reach Memex. Check your internet connection and try again.`,
      );
      (normalizedError as Error & { cause?: unknown }).cause = error;
      return normalizedError;
    }
    return error;
  }

  const statusText = response.statusText ? ` ${response.statusText}` : "";
  const {
    message: responseMessage,
    errorCode,
    provider,
  } = await extractErrorMessageFromResponse(response, deps);
  const normalizedMessage =
    response.status === 503 &&
    deps.isLocalRuntime() &&
    isDnsResolutionFailure(responseMessage)
      ? `[CloudFunctionsService] ${String(
          functionName,
        )} failed (${response.status}${statusText}): Local Memex services are unavailable right now. Restart the local Memex backend and try again.`
      : `[CloudFunctionsService] ${String(
          functionName,
        )} failed (${response.status}${statusText})${
          responseMessage ? `: ${responseMessage}` : ""
        }`;

  const normalizedError = new Error(normalizedMessage);
  (normalizedError as Error & { cause?: unknown }).cause = error;
  if (errorCode) {
    (normalizedError as Error & { errorCode?: string }).errorCode = errorCode;
  }
  if (provider) {
    (normalizedError as Error & { provider?: AiRuntimeProvider }).provider =
      provider;
  }
  return normalizedError;
}
