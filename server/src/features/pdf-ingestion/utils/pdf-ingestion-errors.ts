const MAX_PAGE_JOB_ERROR_MESSAGE_LENGTH = 4000;

export function getErrorMessage(error: unknown) {
  if (
    error instanceof Error &&
    error.message.trim().length > 0 &&
    error.message !== "{}"
  ) {
    return error.message;
  }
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
    ? `Unknown ${constructorName} thrown by PDF ingestion runner`
    : "Unknown object thrown by PDF ingestion runner";
}

function truncateErrorMessage(message: string) {
  if (message.length <= MAX_PAGE_JOB_ERROR_MESSAGE_LENGTH) {
    return message;
  }

  return `${message.slice(0, MAX_PAGE_JOB_ERROR_MESSAGE_LENGTH - 3)}...`;
}

function normalizeErrorBodyForStorage(body: string) {
  const trimmed = body.trim();
  if (!trimmed) {
    return null;
  }

  try {
    return JSON.stringify(JSON.parse(trimmed));
  } catch {
    return trimmed;
  }
}

export function getPageJobErrorMessage(error: unknown) {
  const message = getErrorMessage(error);
  if (!error || typeof error !== "object") {
    return truncateErrorMessage(message);
  }

  const status =
    "status" in error &&
    typeof error.status === "number" &&
    Number.isFinite(error.status)
      ? error.status
      : null;
  const body =
    "body" in error && typeof error.body === "string"
      ? normalizeErrorBodyForStorage(error.body)
      : null;
  const isProviderApiError =
    ("name" in error && error.name === "OpenRouterApiError") ||
    status != null ||
    body != null;

  if (!isProviderApiError) {
    return truncateErrorMessage(message);
  }

  const statusPrefix = status == null ? "" : ` status=${status}`;
  const bodySuffix = body && body !== message ? ` body=${body}` : "";
  return truncateErrorMessage(
    `OpenRouter API error${statusPrefix}: ${message}${bodySuffix}`,
  );
}

export function normalizeError(error: unknown, context: string = "") {
  if (error instanceof Error) {
    return error;
  }

  const message = getErrorMessage(error);
  const wrappedError = new Error(context ? `${context}: ${message}` : message);
  if (error && typeof error === "object") {
    wrappedError.cause = error;
    for (const key of ["code", "details", "hint"]) {
      if (key in error) {
        Object.assign(wrappedError, { [key]: Reflect.get(error, key) });
      }
    }
  }

  return wrappedError;
}

export function throwIfDatabaseError(error: unknown, context: string) {
  if (error) {
    throw normalizeError(error, context);
  }
}

export function isUniqueConstraintError(error: unknown) {
  if (!error || typeof error !== "object") {
    return false;
  }
  const code =
    "code" in error && typeof error.code === "string" ? error.code : "";
  const message =
    "message" in error && typeof error.message === "string"
      ? error.message
      : "";
  return code === "23505" || message.toLowerCase().includes("duplicate key");
}
