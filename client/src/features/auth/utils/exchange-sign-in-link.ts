import { Effect } from "effect";
import type { AuthBackgroundRemoteInterface } from "../logic/types";
import type { SignInLinkServiceInterface } from "../services/types";

/** The link works once, so a started exchange also signs in when the page closes. */
export function exchangeSignInLink({
  auth,
  signInLink,
  token,
}: {
  auth: Pick<AuthBackgroundRemoteInterface, "loginWithToken">;
  signInLink: SignInLinkServiceInterface;
  token: string;
}) {
  return Effect.gen(function* () {
    const session = yield* signInLink.exchange(token);
    return yield* Effect.tryPromise({
      try: () => auth.loginWithToken(session),
      catch: (error) => error,
    });
  }).pipe(Effect.uninterruptible);
}
