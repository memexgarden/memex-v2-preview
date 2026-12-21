/**
 * The changes of one kind of entity that a write made. `upsert` holds the
 * whole new entities, as the read routes give them. The client puts them in
 * its cache, so it computes no field that the server computes.
 */
export interface EntityChanges<Entity, Id = string> {
  upsert?: Entity[];
  remove?: Id[];
}

/**
 * The body of each write route that changes data that the client caches. The
 * API client sends `changes` on one app-wide channel before the caller reads
 * the response, and each global plugin merges its own kinds. `Changes` is the
 * project's map of entity kinds, `ApiChanges` in the backend's API type.
 */
export interface ChangeEnvelope<Result, Changes extends object> {
  result: Result;
  changes: Changes;
}

export function readEnvelopeChanges(body: unknown): object | null {
  if (typeof body !== "object" || body === null || !("changes" in body)) {
    return null;
  }
  const { changes } = body;
  return typeof changes === "object" && changes !== null ? changes : null;
}
