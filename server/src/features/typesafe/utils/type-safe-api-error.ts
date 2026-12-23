export class TypeSafeApiError extends Error {
  constructor(
    readonly status: number,
    readonly retryAfterMs?: number,
  ) {
    super(`TypeSafe evaluation failed (HTTP ${status})`);
    this.name = "TypeSafeApiError";
  }
}
