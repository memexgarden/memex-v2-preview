import { Effect } from "effect";
import type { AppAuthServiceInterface } from "@/features/auth/services/types";
import { cacheRead, runCacheRead } from "@/features/core/utils/cache-read";
import {
  AccountChangedError,
  readAccountAccessToken,
} from "@/features/core/utils/require-current-account";

type AccountReader = Pick<AppAuthServiceInterface, "getCurrentUser">;

/** The signed-in account. Fails when it is not the one that the caller shows. */
export function requireAccount(
  auth: AccountReader,
  expectedUserId?: string,
): Effect.Effect<string, unknown> {
  return cacheRead(() => auth.getCurrentUser()).pipe(
    Effect.flatMap((user) => {
      if (!user) return Effect.fail(new Error("No current user"));
      return expectedUserId === undefined || user.uid === expectedUserId
        ? Effect.succeed(user.uid)
        : Effect.fail(new AccountChangedError());
    }),
  );
}

/**
 * Runs one write at a time, also after a failed one. A write belongs to the
 * account that was signed in when the caller asked for it. Its access token
 * pins the request, so a write that waited never reaches the next account.
 */
export class AccountWriteQueue {
  private last: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly auth: AccountReader &
      Pick<AppAuthServiceInterface, "getCurrentSession">,
  ) {}

  run<A>(
    write: (account: {
      userId: string;
      accessToken: string;
    }) => Effect.Effect<A, unknown>,
    expectedUserId?: string,
  ): Promise<A> {
    const { auth, last } = this;
    const result = runCacheRead(
      Effect.gen(function* () {
        const userId = yield* requireAccount(auth, expectedUserId);
        yield* Effect.promise(() => last);
        const accessToken = yield* readAccountAccessToken(auth, userId);
        return yield* write({ userId, accessToken });
      }),
    );
    // A refused write ends early, but the write before it can still run.
    // The queue drops the results, or it would keep those of all earlier writes.
    this.last = Promise.allSettled([last, result]).then(() => undefined);
    return result;
  }
}
