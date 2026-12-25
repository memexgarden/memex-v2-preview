import { Effect } from "effect";
import {
  AccountChangedError,
  readAccountAccessToken,
} from "@/features/core/utils/require-current-account";
import type { PageInteractionsBackgroundDeps } from "./operation-context";

export async function requireCurrentUserId(
  deps: PageInteractionsBackgroundDeps,
  expectedUserId?: string,
): Promise<string> {
  const userId = (await deps.services.auth.getCurrentUser())?.uid;
  if (expectedUserId !== undefined && userId !== expectedUserId) {
    throw new AccountChangedError();
  }
  if (!userId) {
    throw new Error("User ID is required");
  }
  return userId;
}

/** The account of a write, and the token that keeps the request in it. */
export function requireWriteAccount(
  deps: PageInteractionsBackgroundDeps,
  expectedUserId?: string,
): Effect.Effect<{ userId: string; accessToken: string }, unknown> {
  return Effect.gen(function* () {
    const userId = yield* Effect.tryPromise({
      try: () => requireCurrentUserId(deps, expectedUserId),
      catch: (error) => error,
    });
    const accessToken = yield* readAccountAccessToken(
      deps.services.auth,
      userId,
    );
    return { userId, accessToken };
  });
}
