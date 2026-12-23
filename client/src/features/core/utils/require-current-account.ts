import type { AuthSessionPayload } from "@app/common/features/auth/services/types";

const ACCOUNT_CHANGED = "ACCOUNT_CHANGED";

export class AccountChangedError extends Error {
  readonly errorCode = ACCOUNT_CHANGED;

  constructor() {
    super("Your account changed.");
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
