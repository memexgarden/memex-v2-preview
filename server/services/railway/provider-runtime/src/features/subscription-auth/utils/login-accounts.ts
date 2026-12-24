import { Effect } from "effect";
import type { SupabaseClient } from "@supabase/supabase-js";
import type {
  AiRuntimeCapabilitySnapshot,
  AiRuntimeConnection,
} from "../../core/types";
import type { AiRuntimeStorageInterface } from "../../provider-state/types";
import { attempt } from "../../core/utils/attempt";

type AuthAdmin = SupabaseClient["auth"]["admin"];

interface LoginAccountDeps {
  capabilities(
    provider: "codex" | "claude" | "grok",
  ): AiRuntimeCapabilitySnapshot;
  /** Runs when the login gave the account a connection. */
  onConnected(connection: AiRuntimeConnection): void;
}

/** The subjects of the user's identities at one login provider. */
export function getLoginSubjects(
  authAdmin: Pick<AuthAdmin, "getUserById">,
  userId: string,
  provider: string,
): Effect.Effect<Set<string>, unknown> {
  return Effect.gen(function* () {
    const { data, error } = yield* attempt(() => authAdmin.getUserById(userId));
    if (error) return yield* Effect.fail(error);
    const subjects = new Set<string>();
    for (const entry of data.user.identities ?? []) {
      const subject = entry.identity_data?.sub;
      if (entry.provider === provider && typeof subject === "string" && subject)
        subjects.add(subject);
    }
    return subjects;
  });
}

/** Keeps the email of the login account beside the user's own email. */
export function saveLoginContact(
  authAdmin: Pick<AuthAdmin, "updateUserById">,
  userId: string,
  identity: { email: string | null; emailVerified: boolean },
): Effect.Effect<void, unknown> {
  return Effect.gen(function* () {
    const updated = yield* attempt(() =>
      authAdmin.updateUserById(userId, {
        user_metadata: {
          contact_email: identity.email,
          contact_email_verified: identity.emailVerified,
        },
      }),
    );
    if (updated.error) return yield* Effect.fail(updated.error);
  });
}

/** Connects the ChatGPT account that the user signed in with. */
export function connectChatgptLogin(
  deps: LoginAccountDeps & {
    storage: Pick<AiRuntimeStorageInterface, "connectCodexSubscription">;
  },
  login: { userId: string; credential: string },
): Effect.Effect<void, unknown> {
  return deps.storage
    .connectCodexSubscription({
      ...login,
      displayName: "ChatGPT",
      capabilities: deps.capabilities("codex"),
    })
    .pipe(Effect.map((connection) => deps.onConnected(connection)));
}

/**
 * Connects the account that the user signed in with, unless the user already
 * has a connected subscription of that provider.
 */
export function connectSubscriptionLogin(
  deps: LoginAccountDeps & {
    storage: Pick<
      AiRuntimeStorageInterface,
      "createConnection" | "listConnections"
    >;
  },
  login: {
    userId: string;
    credential: string;
    provider: "claude" | "grok";
    displayName: string;
  },
): Effect.Effect<void, unknown> {
  const { userId, provider } = login;
  return Effect.gen(function* () {
    const existing = yield* deps.storage.listConnections(userId);
    if (
      existing.some(
        (entry) =>
          entry.provider === provider &&
          entry.authMode === "subscription" &&
          entry.status === "connected",
      )
    )
      return;
    const connection = yield* deps.storage.createConnection({
      ...login,
      authMode: "subscription",
      capabilities: deps.capabilities(provider),
    });
    deps.onConnected(connection);
  });
}
