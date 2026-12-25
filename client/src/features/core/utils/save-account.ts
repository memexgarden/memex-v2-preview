import { Effect } from "effect";
import {
  AccountChangedError,
  readSessionUserId,
  requireSessionUserId,
} from "./require-current-account";
import { trackAccount } from "./track-account";

/** The account that starts a save. */
interface SaveAccount {
  /** Undefined when nobody is signed in, or when the runtime does not know. */
  userId: string | undefined;
  /** Fails after another account signed in. */
  requireSame(): Effect.Effect<void, unknown>;
}

/** Each runtime of the site scripts gives its own reader. */
export type ReadSaveAccount = () => Effect.Effect<SaveAccount, unknown>;

/** For the extension, where the background has the session. */
export function createSessionAccountReader(
  auth: Parameters<typeof readSessionUserId>[0],
): ReadSaveAccount {
  return () =>
    readSessionUserId(auth).pipe(
      Effect.map((userId) => ({
        userId,
        requireSame: () => requireSessionUserId(auth, userId),
      })),
    );
}

/** For the page helper of the phone, which has no session to ask for. */
export function createPageStateAccountReader(
  readUser: () => { id: string } | null | undefined,
): ReadSaveAccount {
  return () =>
    Effect.sync(() => {
      const userId = readUser()?.id;
      const isSameAccount = trackAccount(() => ({ user: readUser() }));
      return {
        userId,
        requireSame: () =>
          Effect.suspend(() =>
            isSameAccount()
              ? Effect.void
              : Effect.fail(new AccountChangedError()),
          ),
      };
    });
}
