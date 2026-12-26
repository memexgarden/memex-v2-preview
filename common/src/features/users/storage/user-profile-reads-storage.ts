import { Effect, Exit, Fiber } from "effect";
import type { CommonDataClient } from "@app/common/features/core/database/database-client-types";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import type { UserDoc } from "../types";
import { mapRowsToUserDoc } from "../utils/user-row-mapping";

type Profile = UserDoc | null;

async function query({
  storage,
  userId,
  signal,
}: {
  storage: CommonDataClient;
  userId: string;
  signal?: AbortSignal;
}) {
  const rows = storage.from("user_profiles").select("*").eq("id", userId);
  return (signal ? rows.abortSignal(signal) : rows).maybeSingle();
}

function readProfile(
  userId: string,
  { data, error }: Awaited<ReturnType<typeof query>>,
): Profile {
  if (error) {
    throw new Error(
      `Failed to get user: ${error.message || error.code || JSON.stringify(error)}`,
      { cause: error },
    );
  }
  if (!data) return null;
  if (data.id !== userId) throw new Error("User profile ID mismatch");
  return mapRowsToUserDoc(data);
}

/**
 * Joins the reads of a profile that run at the same time. Without
 * `keepProfiles`, a later read asks the database again.
 */
export function createUserProfileReads(
  storage: CommonDataClient,
  { keepProfiles = true }: { keepProfiles?: boolean } = {},
) {
  const cached = new Map<string, UserDoc>();
  const pending = new Map<string, Fiber.Fiber<Profile, unknown>>();

  function clear(userId?: string) {
    if (userId) {
      cached.delete(userId);
      pending.delete(userId);
    } else {
      cached.clear();
      pending.clear();
    }
  }

  function readEffect(userId: string): Effect.Effect<Profile, unknown> {
    return Effect.gen(function* () {
      const ready = cached.get(userId);
      if (ready) return ready;

      const inFlight = pending.get(userId);
      if (inFlight) return yield* Fiber.join(inFlight);

      // A reader can leave without interrupting the query that other readers share.
      const load = Effect.tryPromise({
        try: (signal) => query({ storage, userId, signal }),
        catch: (error) => error,
      }).pipe(
        Effect.flatMap((result) =>
          Effect.try({
            try: () => readProfile(userId, result),
            catch: (error) => error,
          }),
        ),
      );
      const producer = yield* Effect.forkDetach(load, {
        startImmediately: true,
      });
      pending.set(userId, producer);
      producer.addObserver((exit) => {
        if (pending.get(userId) !== producer) return;
        pending.delete(userId);
        if (keepProfiles && Exit.isSuccess(exit) && exit.value) {
          cached.set(userId, exit.value);
        }
      });
      return yield* Fiber.join(producer);
    });
  }

  function read(userId: string): Promise<Profile> {
    return runBoundaryEffect(readEffect(userId));
  }

  return { clear, readEffect, read };
}
