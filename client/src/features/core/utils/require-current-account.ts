import { Effect } from "effect";
import type { AuthSessionPayload } from "@app/common/features/auth/services/types";

const ACCOUNT_CHANGED = "ACCOUNT_CHANGED";

export class AccountChangedError extends Error {
  readonly errorCode = ACCOUNT_CHANGED;

  constructor() {
    super(
      "Your account changed. Check which account is signed in, then try again.",
    );
  }
}

export function isAccountChangedError(error: unknown): boolean {
  return (
    error != null &&
    typeof error === "object" &&
    "errorCode" in error &&
    error.errorCode === ACCOUNT_CHANGED
  );
}

export function requireCurrentAccountAccessToken(
  session: AuthSessionPayload | null,
): string {
  if (!session?.accessToken) throw new AccountChangedError();
  return session.accessToken;
}

/**
 * The token that pins a request to the account that started the work. The
 * server then never reads the request as one of the next account.
 */
export function readAccountAccessToken(
  auth: {
    getCurrentSession(params: {
      userId: string;
    }): Promise<AuthSessionPayload | null>;
  },
  userId: string,
): Effect.Effect<string, unknown> {
  return Effect.gen(function* () {
    const session = yield* Effect.tryPromise({
      try: () => auth.getCurrentSession({ userId }),
      catch: (error) => error,
    });
    return yield* Effect.try({
      try: () => requireCurrentAccountAccessToken(session),
      catch: (error) => error,
    });
  });
}

interface SessionAuth {
  getCurrentAuthUser(): Promise<{ uid: string } | null>;
}

export function readSessionUserId(
  auth: SessionAuth,
): Effect.Effect<string | undefined, unknown> {
  return Effect.tryPromise({
    try: () => auth.getCurrentAuthUser(),
    catch: (error) => error,
  }).pipe(Effect.map((user) => user?.uid));
}

/** A closed page UI gets no news of a sign-in, so this asks the background. */
export function requireSessionUserId(
  auth: SessionAuth,
  userId: string | undefined,
): Effect.Effect<void, unknown> {
  return readSessionUserId(auth).pipe(
    Effect.flatMap((current) =>
      current === userId ? Effect.void : Effect.fail(new AccountChangedError()),
    ),
  );
}

export function requireCurrentAccount(
  auth: { getCurrentUser(): Promise<{ uid: string } | null> },
  userId: string,
): Effect.Effect<void, unknown> {
  return Effect.gen(function* () {
    const user = yield* Effect.tryPromise({
      try: () => auth.getCurrentUser(),
      catch: (error) => error,
    });
    if (user?.uid !== userId)
      return yield* Effect.fail(new AccountChangedError());
  });
}
