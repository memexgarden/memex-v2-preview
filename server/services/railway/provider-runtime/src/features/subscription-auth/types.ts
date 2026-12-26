import type { Effect } from "effect";
import type { AiRuntimeConnection } from "../core/types";
import type { AiRuntimeConnectionCredential } from "../provider-state/types";

export const OPENROUTER_API_BASE_URL = "https://openrouter.ai/api/v1";

export interface ChatgptIdentity {
  subject: string;
  email: string | null;
  emailVerified: boolean;
  name: string | null;
}

export interface ChatgptIdentityServiceInterface {
  verifyLogin(
    credential: string,
    startedAt: number,
  ): Effect.Effect<ChatgptIdentity, unknown>;
}

export interface ClaudeIdentity {
  subject: string;
  email: string | null;
  emailVerified: boolean;
  name: string | null;
}

export interface ClaudeIdentityServiceInterface {
  verifyLogin(credential: string): Effect.Effect<ClaudeIdentity, unknown>;
}

export interface GrokIdentity {
  subject: string;
  email: string | null;
  emailVerified: boolean;
  name: string | null;
}

export interface GrokIdentityServiceInterface {
  verifyLogin(credential: string): Effect.Effect<GrokIdentity, unknown>;
}

export interface RefreshSubscriptionConnectionResult {
  credential: AiRuntimeConnectionCredential;
  refreshed: boolean;
}

export interface SubscriptionCredentialLease {
  path: string;
  connection: AiRuntimeConnection;
  credential: string;
  signal: AbortSignal;
  /** Saves what the provider wrote to its login file. */
  flush: Effect.Effect<void, unknown>;
  confirmValidation: Effect.Effect<void, unknown>;
  requireReauthentication: Effect.Effect<void, unknown>;
  close: Effect.Effect<void, unknown>;
}

export interface SubscriptionCredentialOwner {
  acquire(params: {
    userId: string;
    connectionId: string;
    connectionCredential?: AiRuntimeConnectionCredential;
    forValidation?: boolean;
    prepare?: (path: string) => Effect.Effect<unknown, unknown>;
  }): Effect.Effect<SubscriptionCredentialLease, unknown>;
  refreshIfNeeded(params: {
    userId: string;
    connectionId: string;
    connectionCredential?: AiRuntimeConnectionCredential;
    refreshLeadMs?: number;
    keepAliveAfterMs?: number;
    force?: boolean;
    signal?: AbortSignal;
  }): Effect.Effect<RefreshSubscriptionConnectionResult, unknown>;
  /** Reports its failures. The next call tries them again. */
  removeObsoleteRecoveryFiles(signal: AbortSignal): Effect.Effect<void>;
  shutdown(): void;
}

export interface SubscriptionTokenRefreshInput {
  provider: "claude" | "codex" | "muse";
  credential: string;
}

export interface SubscriptionTokenRefreshServiceInterface {
  /**
   * Has its own time limit and takes no signal. The provider accepts the old
   * token only once, so a stopped request could lose the new one.
   */
  refresh(
    params: SubscriptionTokenRefreshInput,
  ): Effect.Effect<string, unknown>;
}
