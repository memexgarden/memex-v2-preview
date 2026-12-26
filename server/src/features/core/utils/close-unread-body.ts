import { Effect } from "effect";
import { attempt } from "./attempt";

/**
 * Closes the connection of an answer whose body nobody reads. The caller does
 * not wait: a slow or failed close must not hold or change its own answer.
 */
export function closeUnreadBody(response: Response): Effect.Effect<void> {
  return attempt(async () => response.body?.cancel()).pipe(
    Effect.ignore,
    Effect.forkDetach({ startImmediately: true }),
    Effect.asVoid,
  );
}
