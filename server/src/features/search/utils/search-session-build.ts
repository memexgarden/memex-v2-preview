import { Cause, Deferred, Effect, Exit } from "effect";
import type {
  MemorySearchSession,
  SearchSessionSnapshotPayloadV2,
  SearchSessionStoreInterface,
} from "./types";

const SESSION_BUILD_WAIT_MS = 12_000;

/** The search that built a session ended before the session was ready. */
export class SearchSessionBuildStoppedError extends Error {
  constructor() {
    super("The search that prepared these results stopped");
    this.name = "SearchSessionBuildStoppedError";
  }
}

/** Stores a session whose ranked list other requests can already wait for. */
export function startSearchSessionBuild({
  store,
  userId,
  key,
  id,
}: {
  store: SearchSessionStoreInterface;
  userId: string;
  key: string;
  id?: string;
}) {
  const result = Deferred.makeUnsafe<SearchSessionSnapshotPayloadV2, unknown>();
  const session = store.put(userId, key, { status: "building", result }, id);
  const fail = (error: unknown) => {
    store.delete(session);
    Deferred.doneUnsafe(result, Effect.fail(error));
  };
  return {
    session,
    complete: (payload: SearchSessionSnapshotPayloadV2) => {
      session.state = { status: "ready", payload };
      store.resize(session);
      Deferred.doneUnsafe(result, Effect.succeed(payload));
    },
    fail,
    /** Lets each waiting request search on its own. A ready session stays. */
    stop: () => {
      if (session.state.status === "ready")
        Deferred.doneUnsafe(result, Effect.succeed(session.state.payload));
      else fail(new SearchSessionBuildStoppedError());
    },
  };
}

export const waitForSearchSession = (
  session: MemorySearchSession,
): Effect.Effect<SearchSessionSnapshotPayloadV2, unknown> =>
  Effect.suspend(() =>
    session.state.status === "ready"
      ? Effect.succeed(session.state.payload)
      : Deferred.await(session.state.result).pipe(
          Effect.timeoutOrElse({
            duration: SESSION_BUILD_WAIT_MS,
            orElse: () =>
              Effect.fail(
                new Error(
                  "Search results are still being prepared. Try loading this page again.",
                ),
              ),
          }),
        ),
  );

/** Whether work ended because its reader left, and not because it failed. */
export const wasStopped = <A, E>(exit: Exit.Exit<A, E>): boolean =>
  Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause);
