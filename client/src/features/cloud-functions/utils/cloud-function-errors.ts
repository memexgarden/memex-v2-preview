export const isLocalRuntimeUrl = (url: string): boolean => {
  const normalized = url.toLowerCase();
  return (
    normalized.includes("127.0.0.1") ||
    normalized.includes("localhost") ||
    normalized.includes("10.0.2.2") ||
    normalized.includes("0.0.0.0")
  );
};

export function isInvalidJwtError(error: unknown): boolean {
  if (!error || typeof error !== "object") {
    return false;
  }

  const errorObj = error as {
    message?: unknown;
    error?: unknown;
    details?: unknown;
    status?: unknown;
    code?: unknown;
    context?: unknown;
  };

  const details = [errorObj.message, errorObj.error, errorObj.details]
    .filter((value): value is string => typeof value === "string")
    .map((value) => value.toLowerCase());

  const containsJwtMessage = details.some(
    (detail) =>
      detail.includes("invalid jwt") ||
      detail.includes("jwt is invalid") ||
      detail.includes("jwt malformed") ||
      detail.includes("token verification failed"),
  );

  const numericStatus =
    typeof errorObj.status === "number"
      ? errorObj.status
      : typeof errorObj.code === "number"
        ? errorObj.code
        : null;

  if (containsJwtMessage) {
    return true;
  }

  if (
    numericStatus === 401 &&
    details.some((detail) => detail.includes("jwt"))
  ) {
    return true;
  }

  if (errorObj.context instanceof Response && errorObj.context.status === 401) {
    return true;
  }

  return false;
}

/** An error of a local backend that starts again. */
export function isTransientFunctionError(error: unknown): boolean {
  if (!error || typeof error !== "object") {
    return false;
  }

  const errorObj = error as {
    status?: unknown;
    code?: unknown;
    context?: unknown;
    message?: unknown;
    error?: unknown;
    details?: unknown;
  };
  const responseStatus =
    errorObj.context instanceof Response ? errorObj.context.status : null;
  const numericStatus =
    responseStatus ??
    (typeof errorObj.status === "number"
      ? errorObj.status
      : typeof errorObj.code === "number"
        ? errorObj.code
        : null);
  const details = [errorObj.message, errorObj.error, errorObj.details]
    .filter((value): value is string => typeof value === "string")
    .map((value) => value.toLowerCase());
  const hasTransientRuntimeMessage = details.some(
    (detail) =>
      detail.includes("error reading a body from connection") ||
      detail.includes("service unavailable"),
  );

  return (
    numericStatus === 502 ||
    numericStatus === 503 ||
    numericStatus === 504 ||
    hasTransientRuntimeMessage
  );
}
