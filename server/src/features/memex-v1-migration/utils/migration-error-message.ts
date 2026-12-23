export function getMigrationErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message.trim()) {
    return error.message;
  }
  if (error && typeof error === "object") {
    const candidate = error as Record<string, unknown>;
    const details = [
      candidate.message,
      candidate.details,
      candidate.hint,
      candidate.code,
    ].filter(
      (value): value is string =>
        typeof value === "string" && value.trim().length > 0,
    );
    if (details.length > 0) {
      return [...new Set(details)].join(" | ");
    }
  }
  if (typeof error === "string" && error.trim()) {
    return error;
  }
  return "Unknown V1 migration failure";
}
