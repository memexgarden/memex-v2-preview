import { Effect } from "effect";
import type { AuthBackgroundRemoteInterface } from "@/features/auth/logic/types";

/**
 * Leaves for X to link it to the account `userId`, and to no other one.
 * Starting the link in the web app lets its auth client take the callback; the
 * relay page it returns to sends the session to the opener.
 */
export function startXLink({
  auth,
  redirectTo,
  userId,
}: {
  auth: Pick<AuthBackgroundRemoteInterface, "linkOAuthIdentity">;
  redirectTo: string;
  userId: string;
}): Effect.Effect<void, unknown> {
  return Effect.tryPromise({
    try: () => auth.linkOAuthIdentity("twitter", { userId, redirectTo }),
    catch: (error) => error,
  }).pipe(Effect.asVoid);
}
