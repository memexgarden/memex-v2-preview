import { Effect, Exit } from "effect";
import { makeSignature } from "better-auth/crypto";

// Both keep the thrown error itself as the failure, because callers read its
// database code or API status. server.mjs logs only its name.
export const attempt = (operation) =>
  Effect.tryPromise({
    try: () => Promise.resolve(operation()),
    catch: (error) => error,
  });
export const check = (validate) =>
  Effect.try({ try: validate, catch: (error) => error });

/** Creates a session and deletes it again unless `respond` gives it to its owner. */
export const issueSession = Effect.fnUntraced(function* ({
  auth,
  request,
  userId,
  respond,
}) {
  const ctx = yield* attempt(() => auth.$context);
  return yield* Effect.acquireUseRelease(
    attempt(() =>
      ctx.internalAdapter.createSession(userId, false, {
        ipAddress: request.headers.get("x-forwarded-for") || "",
        userAgent: request.headers.get("user-agent") || "",
      }),
    ),
    ({ token }) =>
      attempt(() => makeSignature(token, ctx.secret)).pipe(
        Effect.flatMap((signature) => respond(`${token}.${signature}`)),
      ),
    ({ token }, exit) =>
      Exit.isSuccess(exit) && exit.value.ok
        ? Effect.void
        : attempt(() => ctx.internalAdapter.deleteSession(token)),
  );
});
