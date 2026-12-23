// Remote errors may echo query text or credentials. Keep errors safe for worker logs.
export class QdrantHttpError extends Error {
  constructor(
    method: string,
    readonly status: number,
    message = `Qdrant ${method} request failed with HTTP ${status}`,
  ) {
    super(message);
  }
}
