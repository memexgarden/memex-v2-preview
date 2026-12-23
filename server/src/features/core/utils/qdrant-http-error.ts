/**
 * The default message has no remote text, because that text can echo query
 * text or credentials. A caller that passes a message decides what it shows.
 */
export class QdrantHttpError extends Error {
  constructor(
    method: string,
    readonly status: number,
    message = `Qdrant ${method} request failed with HTTP ${status}`,
  ) {
    super(message);
  }
}
