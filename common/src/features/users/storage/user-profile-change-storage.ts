import { Effect } from "effect";
import type { CommonDataClient } from "@app/common/features/core/database/database-client-types";
import type {
  Tables,
  TablesUpdate,
} from "@app/common/features/core/database/database.types";
import { readDatabaseRow } from "../../core/storage/database-row-read";

const MAX_ATTEMPTS = 5;

type ChangeableProfile = Pick<
  Tables<"user_profiles">,
  "settings" | "onboarding_path"
>;

/**
 * Changes the stored profile of a user. Another write between the read and the
 * write starts it again with the new values, so both changes stay. Returns the
 * row before the change, or null when the user has no profile. A started change
 * finishes.
 */
export function changeUserProfile(
  deps: {
    storage: CommonDataClient;
    clearUserCache: (userId: string) => void;
  },
  userId: string,
  change: (stored: ChangeableProfile) => TablesUpdate<"user_profiles">,
): Effect.Effect<ChangeableProfile | null, unknown> {
  const profiles = () => deps.storage.from("user_profiles");
  return Effect.gen(function* () {
    for (let tries = 0; tries < MAX_ATTEMPTS; tries += 1) {
      const row = yield* readDatabaseRow((signal) =>
        profiles()
          .select("settings, onboarding_path, updated_at")
          .eq("id", userId)
          .abortSignal(signal)
          .maybeSingle(),
      );
      if (!row) return null;
      const changes = yield* Effect.try({
        try: () => change(row),
        catch: (error) => error,
      });
      // The database sets `updated_at` at each update of the row.
      const { data, error } = yield* Effect.tryPromise({
        try: () =>
          profiles()
            .update(changes)
            .eq("id", userId)
            .eq("updated_at", row.updated_at)
            .select("id"),
        catch: (failure) => failure,
      });
      if (error) return yield* Effect.fail(error);
      if (data.length > 0) return row;
    }
    return yield* Effect.fail(
      new Error("Other changes of the user profile kept this write out"),
    );
  }).pipe(
    Effect.ensuring(Effect.sync(() => deps.clearUserCache(userId))),
    Effect.uninterruptible,
  );
}
