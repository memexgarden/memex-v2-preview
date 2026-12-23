import { Cause, Effect } from "effect";
import { formatAuthError } from "@/features/auth/utils/auth-form-errors";
import type { AuthPageLogicState } from "./logic-types";

const POLL_INTERVAL_MS = 2000;

type LoginStatus = {
  status:
    | "pending"
    | "waiting_for_user"
    | "completed"
    | "failed"
    | "expired"
    | "cancelled";
  error?: string;
};

/**
 * Starts the login of one provider and polls it to its end. A cancel or a
 * closed page interrupts it.
 */
export function followSubscriptionLogin<Status extends LoginStatus>({
  service,
  providerName,
  getPairingUpdate,
  setState,
}: {
  service: {
    start(): Effect.Effect<Status, unknown>;
    getStatus(): Effect.Effect<Status, unknown>;
    complete(): Effect.Effect<void, unknown>;
  };
  providerName: string;
  getPairingUpdate: (
    status: Status | { status: "failed" },
  ) => Partial<AuthPageLogicState>;
  setState: (updates: Partial<AuthPageLogicState>) => void;
}): Effect.Effect<void, unknown> {
  return Effect.gen(function* () {
    let status = yield* service.start();
    while (true) {
      setState(getPairingUpdate(status));
      if (status.status === "completed") {
        return yield* service.complete();
      }
      if (["failed", "expired", "cancelled"].includes(status.status)) {
        setState({
          isLoading: false,
          error:
            status.error ||
            `${providerName} sign-in ended. Go back and try again.`,
        });
        return;
      }
      yield* Effect.sleep(POLL_INTERVAL_MS);
      status = yield* service.getStatus();
    }
  }).pipe(
    Effect.tapCause((cause) =>
      Effect.sync(() =>
        setState({
          ...getPairingUpdate({ status: "failed" }),
          isLoading: false,
          error: formatAuthError(Cause.squash(cause)),
        }),
      ),
    ),
  );
}
