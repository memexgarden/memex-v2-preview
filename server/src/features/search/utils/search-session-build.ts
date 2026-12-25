import { Cause, Deferred, Effect, Exit } from "effect";
import { readEffect } from "../../core/utils/read-effect";
import { startSharedWork, type SharedWork } from "./shared-work";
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
  work,
}: {
  store: SearchSessionStoreInterface;
  userId: string;
  key: string;
  id?: string;
  work?: SharedWork<unknown>;
}) {
  const result = Deferred.makeUnsafe<SearchSessionSnapshotPayloadV2, unknown>();
  const session = store.put(
    userId,
    key,
    { status: "building", result, work },
    id,
  );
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
  Effect.suspend(() => {
    const { state } = session;
    if (state.status === "ready") return Effect.succeed(state.payload);
    const ready = Deferred.await(state.result).pipe(
      Effect.timeoutOrElse({
        duration: SESSION_BUILD_WAIT_MS,
        orElse: () =>
          Effect.fail(
            new Error(
              "Search results are still being prepared. Try loading this page again.",
            ),
          ),
      }),
    );
    const { work } = state;
    return work
      ? Effect.acquireUseRelease(
          Effect.sync(work.enter),
          () => ready,
          () => Effect.sync(work.leave),
        )
      : ready;
  });

type SearchSessionBuild = ReturnType<typeof startSearchSessionBuild>;

/**
 * Builds a lost session again under its ID. The build belongs to every request
 * that waits for the session, so one that leaves does not end it for the rest.
 */
export const rebuildSharedSearchSession = <A>({
  execute,
  onFailure,
  ...target
}: {
  store: SearchSessionStoreInterface;
  userId: string;
  key: string;
  id: string;
  /** Completes the build, and returns what the first request needs. */
  execute: (
    build: SearchSessionBuild,
    signal: AbortSignal,
  ) => Effect.Effect<A, unknown>;
  onFailure: (error: unknown) => void;
}): Effect.Effect<{ session: MemorySearchSession; result: A }, unknown> =>
  Effect.acquireUseRelease(
    Effect.sync(() => {
      const work = startSharedWork({
        execute: (signal) =>
          execute(build, signal).pipe(
            Effect.onExit((exit) =>
              Effect.sync(() => {
                if (Exit.isSuccess(exit) || signal.aborted || wasStopped(exit))
                  return;
                const error = Cause.squash(exit.cause);
                build.fail(error);
                onFailure(error);
              }),
            ),
          ),
        onEnd: () => build.stop(),
      });
      const build = startSearchSessionBuild({ ...target, work });
      work.enter();
      return { session: build.session, work };
    }),
    ({ session, work }) =>
      readEffect(() => work.promise).pipe(
        Effect.map((result) => ({ session, result })),
      ),
    ({ work }) => Effect.sync(work.leave),
  );

/** Whether work ended because its reader left, and not because it failed. */
export const wasStopped = <A, E>(exit: Exit.Exit<A, E>): boolean =>
  Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause);
