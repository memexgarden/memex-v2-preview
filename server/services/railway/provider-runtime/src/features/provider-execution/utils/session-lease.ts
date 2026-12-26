import { Effect } from "effect";
import { sleepUnrefEffect } from "../../core/utils/runtime-scope";
import type {
  AiRuntimeStorageInterface,
  RenewSessionLeaseParams,
} from "../../provider-state/types";

const RENEW_INTERVAL_MS = 5_000;

/**
 * Shorter than the renewed lease by more than one renewal and its time limit,
 * so that a run without database access stops before another one can start.
 */
const GIVE_UP_AFTER_MS = 15_000;

/** The same for each writer, so that the chat gets the error only one time. */
export const LEASE_LOST_EVENT_ID = "session_lease_lost";

export class SessionLeaseLostError extends Error {
  constructor() {
    super(
      "The answer stopped because the AI service restarted or lost its connection. Send your message again to continue.",
    );
    this.name = "SessionLeaseLostError";
  }
}

/**
 * Keeps the session of a run while its process works on it. The lease of a
 * dead process ends soon. The wall clock also counts the time in which this
 * process was paused.
 */
export function keepSessionLease(
  storage: Pick<AiRuntimeStorageInterface, "renewSessionLease">,
  params: {
    lease: RenewSessionLeaseParams;
    isLeased: () => boolean;
    onLost: (error: SessionLeaseLostError) => void;
  },
): Effect.Effect<void> {
  return Effect.gen(function* () {
    let renewedAt = Date.now();
    while (params.isLeased()) {
      const startedAt = Date.now();
      const renewal = yield* Effect.result(
        storage.renewSessionLease(params.lease),
      );
      if (renewal._tag === "Success") {
        renewedAt = startedAt;
      } else if (
        params.isLeased() &&
        Date.now() - renewedAt >= GIVE_UP_AFTER_MS
      ) {
        console.error("Provider run lost its session lease", {
          executionId: params.lease.executionId,
        });
        params.onLost(new SessionLeaseLostError());
        return;
      }
      yield* sleepUnrefEffect(RENEW_INTERVAL_MS);
    }
  });
}
