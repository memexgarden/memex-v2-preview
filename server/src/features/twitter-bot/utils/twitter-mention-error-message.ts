function truncateErrorMessage(value: string, maxLength = 500): string {
  const normalized = value.replace(/\s+/g, " ").trim();
  if (!normalized) {
    return normalized;
  }

  return normalized.length > maxLength
    ? `${normalized.slice(0, maxLength)}...`
    : normalized;
}

function serializeUnknownError(error: unknown): string | null {
  if (error == null) {
    return null;
  }

  if (typeof error === "string" && error.trim().length > 0) {
    return truncateErrorMessage(error);
  }

  if (
    typeof error === "number" ||
    typeof error === "boolean" ||
    typeof error === "bigint"
  ) {
    return String(error);
  }

  if (typeof error === "object") {
    try {
      const serialized = JSON.stringify(error);
      return serialized && serialized !== "{}"
        ? truncateErrorMessage(serialized)
        : null;
    } catch {
      return null;
    }
  }

  return null;
}

export function normalizeErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message.trim().length > 0) {
    const baseMessage = truncateErrorMessage(error.message);
    const causeMessage = serializeUnknownError(
      (error as Error & { cause?: unknown }).cause,
    );
    return causeMessage
      ? `${baseMessage} (cause: ${causeMessage})`
      : baseMessage;
  }

  if (error && typeof error === "object") {
    const message = (error as { message?: unknown }).message;
    if (typeof message === "string" && message.trim().length > 0) {
      return truncateErrorMessage(message);
    }

    const code = (error as { code?: unknown }).code;
    const status = (error as { status?: unknown }).status;
    const details = [code, status]
      .filter(
        (value): value is string | number =>
          typeof value === "string" || typeof value === "number",
      )
      .map((value) => String(value));
    if (details.length > 0) {
      return `Twitter bot processing error (${details.join(", ")})`;
    }

    const serialized = serializeUnknownError(error);
    if (serialized) {
      return `Twitter bot processing error (${serialized})`;
    }
  }

  const serializedPrimitive = serializeUnknownError(error);
  if (serializedPrimitive) {
    return `Twitter bot processing error (${serializedPrimitive})`;
  }

  return "Unknown Twitter bot processing error";
}
