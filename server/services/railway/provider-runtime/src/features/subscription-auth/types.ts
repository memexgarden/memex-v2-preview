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
  verifyFreshLogin(
    credential: string,
    startedAt: number,
  ): Promise<ChatgptIdentity>;
}

export interface ClaudeIdentity {
  subject: string;
  email: string | null;
  emailVerified: boolean;
  name: string | null;
}

export interface ClaudeIdentityServiceInterface {
  verifyFreshLogin(credential: string): Promise<ClaudeIdentity>;
}

export interface GrokIdentity {
  subject: string;
  email: string | null;
  emailVerified: boolean;
  name: string | null;
}

export interface GrokIdentityServiceInterface {
  verifyFreshLogin(credential: string): Promise<GrokIdentity>;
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
  flush(): Promise<void>;
  confirmValidation(): Promise<void>;
  requireReauthentication(): Promise<void>;
  close(): Promise<void>;
}

export interface SubscriptionCredentialOwner {
  acquire(params: {
    userId: string;
    connectionId: string;
    connectionCredential?: AiRuntimeConnectionCredential;
    forValidation?: boolean;
    prepare?: (path: string) => Promise<void>;
  }): Promise<SubscriptionCredentialLease>;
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
  signal?: AbortSignal;
}

export interface SubscriptionTokenRefreshServiceInterface {
  refresh(
    params: SubscriptionTokenRefreshInput,
  ): Effect.Effect<string, unknown>;
}
