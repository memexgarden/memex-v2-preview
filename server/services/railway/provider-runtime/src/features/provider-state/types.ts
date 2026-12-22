import type { OpenRouterBillingCredential } from "@app/common/features/ai-runtime/provider-runtime-service";
import type {
  AiExecutionRequest,
  AiRuntimeCapabilitySnapshot,
  AiRuntimeConnection,
  AiRuntimeJsonObject,
  AiRuntimeJsonValue,
  AiRuntimeProvider,
} from "../core/types";

export interface AiRuntimeConnectionCredential {
  connection: AiRuntimeConnection;
  credential: string;
  credentialIv: string;
  credentialVersion: number;
  credentialWorkId?: string;
  /** When a credential was last committed, from `runtime_metadata.credentialPersistedAt`. */
  credentialPersistedAt?: string;
}

export interface AiRuntimeEncryptedConnectionCredential {
  connection: AiRuntimeConnection;
  encryptedCredential: { ciphertext: string; iv: string };
  credentialVersion: number;
  credentialWorkId?: string;
  credentialPersistedAt?: string;
}

export interface SubscriptionRefreshClaim {
  claimed: boolean;
  credentialVersion: number;
  claimExpiresAt: string;
}

export interface ConversationRestartTarget {
  currentSessionId?: string;
  conversationRevision: number;
  checkpoint?: {
    executionId: string;
    nativeSessionId?: string;
    stateBundleId?: string;
    stateBundleChecksum?: string;
    stateGeneration: number;
    workspaceId: string;
    runtimeVersion: string;
    adapterVersion: string;
    capabilities: AiRuntimeCapabilitySnapshot;
  };
}

export interface AiRuntimeTaskPreference {
  taskKind: AiExecutionRequest["taskKind"];
  connectionId: string | null;
  modelId: string | null;
  betaEnabled: boolean;
  updatedAt: string;
}

export interface AiRuntimeTaskSelectionContext {
  connections: AiRuntimeConnection[];
  legacyConnections: Pick<AiRuntimeConnection, "id" | "provider">[];
  preferences: AiRuntimeTaskPreference[];
}

export interface CreateConnectionParams {
  userId: string;
  provider: AiRuntimeProvider;
  authMode: "subscription" | "api_key";
  displayName: string;
  providerAccountId?: string;
  credential: string;
  capabilities: AiRuntimeCapabilitySnapshot;
}

export interface ReplaceModelCatalogParams {
  userId: string;
  connectionId: string;
  catalog: AiRuntimeJsonObject;
  expectedLastAttemptAt?: AiRuntimeJsonValue;
}

export interface SaveOpenRouterCredentialParams {
  userId: string;
  billing: OpenRouterBillingCredential;
  credential: string;
  capabilities: AiRuntimeCapabilitySnapshot;
}

export interface SetConnectionValidationParams {
  userId: string;
  connectionId: string;
  credentialIv: string;
  valid: boolean;
  error?: string;
}

export interface SaveSubscriptionCredentialParams {
  userId: string;
  connectionId: string;
  leaseToken: string;
  credential: string;
}

export interface UpdateSubscriptionAuthWorkParams {
  userId: string;
  connectionId: string;
  leaseToken: string;
  action: "commit" | "invalidate" | "validate";
  workId?: string;
  expectedVersion?: number;
  credential?: string;
}

export interface ClaimSubscriptionRefreshParams {
  userId: string;
  connectionId: string;
  claimToken: string;
  leaseSeconds?: number;
}

export interface ReleaseSubscriptionRefreshParams {
  userId: string;
  connectionId: string;
  claimToken: string;
}

export interface ConnectCodexSubscriptionParams {
  userId: string;
  displayName: string;
  credential: string;
  capabilities: AiRuntimeCapabilitySnapshot;
}

export interface RequireReauthenticationParams {
  userId: string;
  connectionId: string;
  leaseToken: string;
}

export interface TaskPreferenceKey {
  userId: string;
  taskKind: AiExecutionRequest["taskKind"];
}

export interface PutTaskPreferenceParams {
  userId: string;
  taskKind: AiExecutionRequest["taskKind"];
  connectionId: string | null;
  modelId?: string | null;
  betaEnabled: boolean;
}
