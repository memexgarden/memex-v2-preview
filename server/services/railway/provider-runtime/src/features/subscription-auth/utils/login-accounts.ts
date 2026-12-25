import { randomUUID } from "node:crypto";
import { Effect } from "effect";
import type { SupabaseClient } from "@supabase/supabase-js";
import type {
  AiRuntimeCapabilitySnapshot,
  AiRuntimeConnection,
} from "../../core/types";
import type { AiRuntimeStorageInterface } from "../../provider-state/types";
import { attempt } from "../../core/utils/attempt";
import type { LoginSave } from "../adapters/pending-login-bridge";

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

/**
 * The answer to an earlier save of this login can get lost. When the user then
 * disconnects the account, a repeated claim must not connect it again.
 */
function wasDisconnected(
  storage: Pick<AiRuntimeStorageInterface, "isConnectionRevoked">,
  { userId, save }: { userId: string; save: LoginSave },
): Effect.Effect<boolean, unknown> {
  return save.connectionId
    ? storage.isConnectionRevoked(userId, save.connectionId)
    : Effect.succeed(false);
}

/** Connects the ChatGPT account that the user signed in with. */
export function connectChatgptLogin(
  deps: LoginAccountDeps & {
    storage: Pick<
      AiRuntimeStorageInterface,
      "connectCodexSubscription" | "isConnectionRevoked"
    >;
  },
  login: { userId: string; credential: string; save: LoginSave },
): Effect.Effect<void, unknown> {
  const { userId, credential, save } = login;
  return Effect.gen(function* () {
    if (yield* wasDisconnected(deps.storage, login)) return;
    const connection = yield* deps.storage.connectCodexSubscription({
      userId,
      credential,
      displayName: "ChatGPT",
      capabilities: deps.capabilities("codex"),
      onSave: (connectionId) => {
        save.connectionId = connectionId;
      },
    });
    deps.onConnected(connection);
  });
}

/**
 * Connects the account that the user signed in with, unless the user already
 * has a connected subscription of that provider.
 */
export function connectSubscriptionLogin(
  deps: LoginAccountDeps & {
    storage: Pick<
      AiRuntimeStorageInterface,
      "createConnection" | "isConnectionRevoked" | "listConnections"
    >;
  },
  login: {
    userId: string;
    credential: string;
    save: LoginSave;
    provider: "claude" | "grok";
    displayName: string;
  },
): Effect.Effect<void, unknown> {
  const { save, ...account } = login;
  const { userId, provider } = account;
  return Effect.gen(function* () {
    if (yield* wasDisconnected(deps.storage, login)) return;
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
    save.connectionId = randomUUID();
    const connection = yield* deps.storage.createConnection({
      ...account,
      id: save.connectionId,
      authMode: "subscription",
      capabilities: deps.capabilities(provider),
    });
    deps.onConnected(connection);
  });
}
