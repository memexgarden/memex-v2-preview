import { combineSignals } from "@app/common/features/core/utils/combine-signals";

/** The server gives up earlier: its longest request waits 45 seconds in all. */
const REQUEST_TIMEOUT_MS = 60_000;

/**
 * Ends a request to an instance that does not answer, up to the end of its
 * body. The server finishes a change that it accepted, so nothing may send the
 * change again by itself.
 */
export async function limitRequest<T>(
  run: (signal: AbortSignal) => Promise<T>,
  signal?: AbortSignal | null,
): Promise<T> {
  const limit = new AbortController();
  const timer = setTimeout(() => limit.abort(), REQUEST_TIMEOUT_MS);
  try {
    return await run(
      signal ? combineSignals(signal, limit.signal) : limit.signal,
    );
  } catch (error) {
    if (!limit.signal.aborted || signal?.aborted) throw error;
    throw new Error(
      "The server did not answer in time. If you made a change, check if it was saved before you try again.",
    );
  } finally {
    clearTimeout(timer);
  }
}
