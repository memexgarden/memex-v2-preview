import type {
  AiExecutionRequest,
  AiRuntimeCapabilitySnapshot,
  AiRuntimeConnection,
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
