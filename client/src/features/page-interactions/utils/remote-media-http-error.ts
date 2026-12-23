export class RemoteMediaHttpError extends Error {
  constructor(
    readonly operation: "pdf",
    readonly status: number,
    readonly statusText: string,
  ) {
    super(`Remote media request failed: ${status} ${statusText}`.trim());
    this.name = "RemoteMediaHttpError";
  }
}
