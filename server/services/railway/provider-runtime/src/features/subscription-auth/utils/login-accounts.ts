import type { SupabaseClient } from "@supabase/supabase-js";
import type {
  AiRuntimeCapabilitySnapshot,
  AiRuntimeConnection,
} from "../../core/types";
import type {
  ConnectCodexSubscriptionParams,
  CreateConnectionParams,
} from "../../provider-state/types";

type AuthAdmin = SupabaseClient["auth"]["admin"];

interface LoginAccountDeps {
  authAdmin: Pick<AuthAdmin, "updateUserById">;
  capabilities(
    provider: "codex" | "claude" | "grok",
  ): AiRuntimeCapabilitySnapshot;
  /** Runs when the login gave the account a connection. */
  onConnected(connection: AiRuntimeConnection): void;
}

interface FinishedLogin {
  userId: string;
  identity: { email: string | null; emailVerified: boolean };
  credential: string;
}

/** The subjects of the user's identities at one login provider. */
export async function getLoginSubjects(
  authAdmin: Pick<AuthAdmin, "getUserById">,
  userId: string,
  provider: string,
): Promise<Set<string>> {
  const { data, error } = await authAdmin.getUserById(userId);
  if (error) throw error;
  const subjects = new Set<string>();
  for (const entry of data.user.identities ?? []) {
    const subject = entry.identity_data?.sub;
    if (entry.provider === provider && typeof subject === "string" && subject)
      subjects.add(subject);
  }
  return subjects;
}

async function saveLoginContact(
  authAdmin: LoginAccountDeps["authAdmin"],
  { userId, identity }: FinishedLogin,
): Promise<void> {
  const updated = await authAdmin.updateUserById(userId, {
    user_metadata: {
      contact_email: identity.email,
      contact_email_verified: identity.emailVerified,
    },
  });
  if (updated.error) throw updated.error;
}

/** Connects the ChatGPT account that the user signed in with. */
export async function attachChatgptLogin(
  deps: LoginAccountDeps & {
    storage: {
      connectCodexSubscription(
        params: ConnectCodexSubscriptionParams,
      ): Promise<AiRuntimeConnection>;
    };
  },
  login: FinishedLogin,
): Promise<void> {
  const connection = await deps.storage.connectCodexSubscription({
    userId: login.userId,
    displayName: "ChatGPT",
    credential: login.credential,
    capabilities: deps.capabilities("codex"),
  });
  deps.onConnected(connection);
  await saveLoginContact(deps.authAdmin, login);
}

/**
 * Connects the account that the user signed in with, unless the user already
 * has a connected subscription of that provider.
 */
export async function attachSubscriptionLogin(
  deps: LoginAccountDeps & {
    storage: {
      listConnections(userId: string): Promise<AiRuntimeConnection[]>;
      createConnection(
        params: CreateConnectionParams,
      ): Promise<AiRuntimeConnection>;
    };
  },
  login: FinishedLogin & {
    provider: "claude" | "grok";
    displayName: string;
  },
): Promise<void> {
  const { userId, provider } = login;
  const existing = await deps.storage.listConnections(userId);
  if (
    !existing.some(
      (entry) =>
        entry.provider === provider &&
        entry.authMode === "subscription" &&
        entry.status === "connected",
    )
  ) {
    const connection = await deps.storage.createConnection({
      userId,
      provider,
      authMode: "subscription",
      displayName: login.displayName,
      credential: login.credential,
      capabilities: deps.capabilities(provider),
    });
    deps.onConnected(connection);
  }
  await saveLoginContact(deps.authAdmin, login);
}
