export type AuthError = { code?: string; message?: string };

export function formatAuthError(error: unknown): string {
  const message =
    (error as AuthError | undefined)?.message ??
    (error instanceof Error ? error.message : null);
  return message ?? "Authentication failed";
}

export function isAuthSessionMissing(error: unknown): boolean {
  return (
    (error as Error | undefined)?.name === "AuthSessionMissingError" ||
    /auth session missing/i.test(formatAuthError(error))
  );
}
