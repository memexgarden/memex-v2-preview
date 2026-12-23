import { Cause, Effect, Exit, Fiber } from "effect";
import type { CommonDataClient } from "@app/common/features/core/database/database-client-types";
import type { UserDoc } from "../types";
import { mapRowsToUserDoc } from "../utils/user-row-mapping";

type Profile = UserDoc | null;
type Entry = Promise<Profile> | Fiber.Fiber<Profile, unknown>;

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

export function createUserProfileReads(storage: CommonDataClient) {
  const entries = new Map<string, Entry>();

  function clear(userId?: string) {
    if (userId) entries.delete(userId);
    else entries.clear();
  }

  function readEffect(userId: string): Effect.Effect<Profile, unknown> {
    return Effect.gen(function* () {
      const cached = entries.get(userId);
      if (cached instanceof Promise) {
        return yield* Effect.tryPromise({
          try: () => cached,
          catch: (error) => error,
        });
      }
      if (cached) return yield* Fiber.join(cached);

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
      entries.set(userId, producer);
      producer.addObserver((exit) => {
        if (entries.get(userId) !== producer) return;
        if (Exit.isSuccess(exit) && exit.value) {
          entries.set(userId, Promise.resolve(exit.value));
        } else {
          entries.delete(userId);
        }
      });
      return yield* Fiber.join(producer);
    });
  }

  function read(userId: string): Promise<Profile> {
    const cached = entries.get(userId);
    if (cached instanceof Promise) return cached;
    if (cached) {
      return new Promise((resolve, reject) => {
        cached.addObserver((exit) => {
          if (Exit.isSuccess(exit)) resolve(exit.value);
          else reject(Cause.squash(exit.cause));
        });
      });
    }

    const evict = () => {
      if (entries.get(userId) === pending) entries.delete(userId);
    };
    const pending = query({ storage, userId })
      .then((result) => readProfile(userId, result))
      .then(
        (user) => {
          if (!user) evict();
          return user;
        },
        (error) => {
          evict();
          throw error;
        },
      );
    entries.set(userId, pending);
    return pending;
  }

  return { clear, readEffect, read };
}
