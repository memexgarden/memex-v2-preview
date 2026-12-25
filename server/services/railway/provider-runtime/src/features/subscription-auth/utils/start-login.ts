import { Effect } from "effect";
import type { EncryptedValue } from "../../core/utils/encryption";
import { assertLoginCanStart } from "./login-capacity";
import type { SubscriptionAuthCeremony } from "./subscription-auth-coordinator";

interface StartableLogin<Identity> {
  id: string;
  expiresAt: number;
  ceremony?: SubscriptionAuthCeremony;
  identity?: Identity;
  credential?: EncryptedValue;
}

export interface LoginCeremonyDependencies<Provider> {
  start: (params: {
    userId: string;
    provider: Provider;
    displayName: string;
    onCredentials: (credential: string) => Effect.Effect<void, unknown>;
  }) => Effect.Effect<SubscriptionAuthCeremony, unknown>;
  cancel: (userId: string, ceremonyId: string) => void;
  encrypt: (credential: string) => EncryptedValue;
}

/** Starts the provider process of a login that has none yet. */
export function startLogin<
  Provider extends SubscriptionAuthCeremony["provider"],
  Identity,
  Login extends StartableLogin<Identity>,
>(params: {
  deps: LoginCeremonyDependencies<Provider>;
  logins: Map<string, Login>;
  login: Login & StartableLogin<Identity>;
  provider: Provider;
  displayName: string;
  verify: (credential: string) => Effect.Effect<Identity, unknown>;
}): Effect.Effect<void, unknown> {
  const { deps, logins, login, provider, displayName } = params;
  const acceptCredential = (credential: string) =>
    Effect.gen(function* () {
      const identity = yield* params.verify(credential);
      if (login.expiresAt <= Date.now() || !logins.has(login.id))
        return yield* Effect.fail(new Error("Login expired"));
      login.identity = identity;
      login.credential = deps.encrypt(credential);
    });

  return Effect.gen(function* () {
    yield* Effect.try({
      try: () => assertLoginCanStart(logins),
      catch: (error) => error,
    });
    // Mark as starting before the wait, to prevent duplicate CLI processes.
    login.ceremony = {
      id: "",
      userId: login.id,
      provider,
      status: "pending",
      createdAt: "",
      updatedAt: "",
      expiresAt: "",
    };
    const ceremony = yield* deps
      .start({
        userId: login.id,
        provider,
        displayName,
        onCredentials: acceptCredential,
      })
      .pipe(
        Effect.tapError(() =>
          Effect.sync(() => {
            login.ceremony = undefined;
          }),
        ),
      );
    if (!logins.has(login.id)) {
      // The cancel or the expiry could not stop a process without an id.
      deps.cancel(login.id, ceremony.id);
      return yield* Effect.fail(new Error("Login expired"));
    }
    login.ceremony = ceremony;
  });
}
