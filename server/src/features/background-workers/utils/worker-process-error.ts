import { getWorkerPayload } from "../types";

export function normalizeBackgroundWorkerProcessError(
  error: unknown,
): Error & { code?: unknown; details?: unknown; hint?: unknown } {
  if (
    error instanceof Error &&
    error.message.trim().length > 0 &&
    error.message !== "{}"
  ) {
    return error;
  }

  const message = getBackgroundWorkerErrorMessage(error);
  const normalizedError: Error & {
    code?: unknown;
    details?: unknown;
    hint?: unknown;
  } = new Error(message);
  if (error && typeof error === "object") {
    normalizedError.cause = error;
    for (const key of ["code", "details", "hint"] as const) {
      if (key in error) {
        normalizedError[key] = getWorkerPayload(error)[key];
      }
    }
  }
  return normalizedError;
}

function getBackgroundWorkerErrorMessage(error: unknown) {
  if (
    error &&
    typeof error === "object" &&
    "message" in error &&
    typeof error.message === "string" &&
    error.message.trim().length > 0 &&
    error.message !== "{}"
  ) {
    return error.message;
  }
  if (typeof error === "string" && error.trim().length > 0) {
    return error;
  }

  try {
    const serialized = JSON.stringify(error);
    if (serialized && serialized !== "{}") {
      return serialized;
    }
  } catch {
    // Fall through to String(error).
  }

  const fallback = String(error);
  if (fallback && fallback !== "[object Object]") {
    return fallback;
  }

  const constructorName =
    error && typeof error === "object" ? error.constructor?.name : "";
  return constructorName && constructorName !== "Object"
    ? `Unknown ${constructorName} thrown by background worker`
    : "Unknown object thrown by background worker";
}

export function serializeBackgroundWorkerError(error: unknown) {
  const normalizedError = normalizeBackgroundWorkerProcessError(error);
  const errorBody: {
    message: string;
    code?: unknown;
    details?: unknown;
    hint?: unknown;
  } = {
    message: normalizedError.message,
  };

  for (const key of ["code", "details", "hint"] as const) {
    if (key in normalizedError) {
      errorBody[key] = normalizedError[key];
    }
  }

  return {
    normalizedError,
    errorBody,
  };
}
