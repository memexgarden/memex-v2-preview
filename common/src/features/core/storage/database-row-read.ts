import type { Effect } from "effect";
import { readDatabase } from "./storage-read";

/**
 * Reads at most one row. A query has no `abortSignal()` after `maybeSingle()`,
 * so `query` attaches the signal before it.
 */
export function readDatabaseRow<
  Result extends { data: unknown; error: unknown },
>(
  query: (signal: AbortSignal) => PromiseLike<Result>,
): Effect.Effect<Result["data"]> {
  return readDatabase(() => ({ abortSignal: query }));
}
