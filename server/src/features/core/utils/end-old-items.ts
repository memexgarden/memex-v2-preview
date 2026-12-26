import { Effect } from "effect";
import type { LoggerServiceInterface } from "@app/common/features/core/services/types";
import type { BackendSentryServiceInterface } from "../../error-handling/types";

/** The most items of one kind that a start ends. The next start ends the rest. */
export const OLD_ITEM_LIMIT = 500;
const CONCURRENCY = 10;

/**
 * Ends items that are too old for the recovery to continue. An item that fails
 * is reported and stays open for the next start, and the others go on.
 * `end` returns false for an item that must stay as it is.
 */
export function endOldItems(params: {
  /** What the items are, for the log and the reports. */
  kind: string;
  ids: string[];
  services: {
    logger: Pick<LoggerServiceInterface, "warn">;
    backendSentry: Pick<BackendSentryServiceInterface, "captureException">;
  };
  end: (id: string) => Effect.Effect<boolean, unknown>;
}): Effect.Effect<string[]> {
  const { kind, ids, end } = params;
  const { logger, backendSentry } = params.services;
  return Effect.forEach(
    ids,
    (id) =>
      end(id).pipe(
        Effect.map((isEnded) => {
          if (!isEnded) return [];
          logger.warn("Ended old unfinished work", { kind, id });
          return [id];
        }),
        Effect.catch((error) =>
          Effect.sync(() => {
            logger.warn("Could not end old unfinished work", {
              kind,
              id,
              error,
            });
            backendSentry.captureException(error, {
              context: `${kind}:end-old-work`,
              extras: { id },
            });
            return [];
          }),
        ),
        Effect.uninterruptible,
      ),
    { concurrency: CONCURRENCY },
  ).pipe(Effect.map((ended) => ended.flat()));
}
