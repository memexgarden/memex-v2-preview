import type { Effect } from "effect";
import type { AiExecutionConversationTurn } from "@app/common/features/ai-runtime/services/types";
import type { OpenRouterBillingCredential } from "@app/common/features/ai-runtime/types";
import type {
  AiExecutionEvent,
  AiExecutionRequest,
  AiRuntimeCapabilitySnapshot,
  AiRuntimeConnection,
  AiRuntimeJsonObject,
  AiRuntimeJsonValue,
  AiRuntimeProvider,
  AiExecution,
  AiExecutionApprovalDecision,
  AiExecutionEventPayload,
  AiExecutionSessionBinding,
  AiExecutionStatus,
  AiExecutionResult,
  AiExecutionStateChanges,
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

/** What a connection could do when its session or execution started. */
export type ConnectionCapabilities = AiRuntimeConnection["capabilities"];

export interface SessionRequestParams {
  userId: string;
  connection: AiRuntimeConnection;
  request: AiExecutionRequest;
}

export interface ResolveConversationRestartParams {
  userId: string;
  connectionId: string;
  threadId: string;
  messageId: string;
  expectedRevision?: number;
}

export interface RestartConversationParams {
  userId: string;
  connection: AiRuntimeConnection;
  request: AiExecutionRequest;
  currentSessionId?: string;
}

export interface RecentCheckpointsParams {
  userId: string;
  connectionId: string;
  updatedAfter: string;
  limit?: number;
}

export interface CommitCheckpointParams {
  sessionId: string;
  executionId: string;
  expectedGeneration: number;
  leaseToken: string;
  nativeSessionId?: string;
  stateBundlePath?: string;
  stateBundleChecksum?: string;
  lastSequence: number;
}

export interface SessionLeaseParams {
  sessionId: string;
  executionId: string;
  leaseToken: string;
}

export interface CreateExecutionParams {
  request: AiExecutionRequest;
  connection: AiRuntimeConnection;
  session: AiExecutionSessionBinding;
}

export interface UpdateExecutionParams {
  userId: string;
  executionId: string;
  status: AiExecutionStatus;
  expectedStatuses?: AiExecutionStatus[];
  error?: AiExecution["error"];
  result?: AiExecution["result"];
}

export interface StartExecutionAttemptParams {
  userId: string;
  connectionId: string;
  sessionId: string;
  executionId: string;
  expectedGeneration: number;
  leaseToken: string;
}

export interface IssueMcpTokenParams {
  execution: AiExecution;
  scopes: string[];
  ttlMs?: number;
}

export interface TerminalEventParams {
  userId: string;
  executionId: string;
  sequence: number;
}

export interface AppendEventParams {
  execution: AiExecution;
  payload: AiExecutionEventPayload;
  providerEventId?: string;
}

export interface CreateApprovalParams {
  execution: AiExecution;
  sessionGeneration: number;
  approval: Extract<
    AiExecutionEventPayload,
    { type: "approval_requested" }
  >["approval"];
}

export interface DecideApprovalParams {
  executionId: string;
  userId: string;
  decision: AiExecutionApprovalDecision;
}

export interface CreateArtifactParams {
  execution: AiExecution;
  artifact: Extract<
    AiExecutionEventPayload,
    { type: "artifact_created" }
  >["artifact"];
}

export type ConversationTurn = NonNullable<
  AiExecutionRequest["conversationHistory"]
>[number];

export interface ConversationTurnsParams {
  userId: string;
  memexThreadId: string;
  beforeMessageId?: string;
}

export interface PersistChatExecutionParams {
  execution: AiExecution;
  session: AiExecutionSessionBinding;
  assistantText: string;
  /** Reasoning the provider exposed while answering, stored with the answer. */
  reasoningText?: string;
  result?: AiExecutionResult;
  committedStateGeneration: number;
  nativeSessionId?: string;
  persistencePhase: "initial" | "final";
  sourceEffects?: AiExecutionStateChanges;
}

export interface ChatExecutionMessagesParams {
  execution: AiExecution;
  session: AiExecutionSessionBinding;
  threadId: string;
  assistantText: string;
  reasoningText?: string;
  result?: AiExecutionResult;
}

export interface ChatRelationshipsParams {
  userId: string;
  threadId: string;
  candidateRootIds: string[];
}

export interface ChatSelectorCandidates {
  userId: string;
  candidateIds: string[];
}

export type EventListener = (event: AiExecutionEvent) => void;

export type MessageDeltaPayload = Extract<
  AiExecutionEventPayload,
  { type: "message_delta" | "reasoning_delta" }
>;

export interface EventAppendInput {
  execution: AiExecution;
  payload: AiExecutionEventPayload;
  providerEventId?: string;
}

export interface AppendOnlyEventPublisher {
  append(params: EventAppendInput): Promise<AiExecutionEvent>;
  appendLive(params: EventAppendInput): AiExecutionEvent;
  bufferMessageDelta(params: {
    execution: AiExecution;
    payload: MessageDeltaPayload;
    providerEventId?: string;
  }): void;
  flush(executionId: string): Promise<number | undefined>;
  listAfter(
    userId: string,
    executionId: string,
    sequence: number,
  ): Effect.Effect<AiExecutionEvent[], unknown>;
  subscribe(executionId: string, listener: EventListener): () => void;
}

export interface NativeStateCheckpoint {
  objectPath: string;
  generation: number;
  checksum?: string;
}

export interface NativeStateHomeLease {
  path: string;
  checkpoint?: NativeStateCheckpoint;
  capture(
    nextGeneration: number,
    excludeRootFiles?: readonly string[],
    workspacePath?: string,
  ): Effect.Effect<NativeStateCheckpoint, unknown>;
  dispose: Effect.Effect<void, unknown>;
}

/** The Storage of the runtime tables. Other features use a `Pick` of it. */
export interface AiRuntimeStorageInterface {
  createConnection(
    params: CreateConnectionParams,
  ): Promise<AiRuntimeConnection>;
  listConnections(userId: string): Promise<AiRuntimeConnection[]>;
  getTaskSelectionContext(
    params: TaskPreferenceKey,
  ): Promise<AiRuntimeTaskSelectionContext>;
  decryptConnectionCredential(
    stored: AiRuntimeEncryptedConnectionCredential,
  ): AiRuntimeConnectionCredential;
  getConnection(
    userId: string,
    connectionId: string,
  ): Promise<AiRuntimeConnection>;
  /** Which of these executions have a saved Stop. */
  listCancelledExecutions(executionIds: string[]): Promise<string[]>;
  getAuthorizedConnectionOwners(
    connectionIds: string[],
  ): Promise<Map<string, string>>;
  listConnectedConnections(
    afterId: string | undefined,
    limit: number,
  ): Promise<AiRuntimeConnection[]>;
  replaceConnectionModelCatalog(
    params: ReplaceModelCatalogParams,
  ): Promise<boolean>;
  getConnectionCredential(
    userId: string,
    connectionId: string,
  ): Promise<AiRuntimeConnectionCredential>;
  saveSubscriptionCredential(
    params: SaveSubscriptionCredentialParams,
  ): Promise<void>;
  updateSubscriptionAuthWork(
    params: UpdateSubscriptionAuthWorkParams,
  ): Promise<number>;
  claimSubscriptionRefresh(
    params: ClaimSubscriptionRefreshParams,
  ): Promise<SubscriptionRefreshClaim>;
  releaseSubscriptionRefresh(
    params: ReleaseSubscriptionRefreshParams,
  ): Promise<void>;
  connectCodexSubscription(
    params: ConnectCodexSubscriptionParams,
  ): Promise<AiRuntimeConnection>;
  requireSubscriptionReauthentication(
    params: RequireReauthenticationParams,
  ): Promise<void>;
  revokeConnection(userId: string, connectionId: string): Promise<void>;
  saveOpenRouterCredential(
    params: SaveOpenRouterCredentialParams,
  ): Promise<AiRuntimeConnection>;
  setConnectionValidation(
    params: SetConnectionValidationParams,
  ): Promise<AiRuntimeConnection>;
  createSession(
    params: SessionRequestParams,
  ): Promise<AiExecutionSessionBinding>;
  resolveConversationRestart(
    params: ResolveConversationRestartParams,
  ): Promise<ConversationRestartTarget>;
  restartConversation(params: RestartConversationParams): Promise<{
    session: AiExecutionSessionBinding;
    execution: AiExecution;
    created: boolean;
  }>;
  getExecutionIfExists(
    userId: string,
    executionId: string,
    capabilities: AiRuntimeCapabilitySnapshot,
  ): Promise<AiExecution | undefined>;
  resolveSession(
    params: SessionRequestParams,
  ): Promise<AiExecutionSessionBinding>;
  getThreadSessionConnectionId(
    userId: string,
    memexThreadId: string,
  ): Promise<string | undefined>;
  listConversationTurns(
    params: ConversationTurnsParams,
  ): Promise<AiExecutionConversationTurn[]>;
  getSession(
    userId: string,
    sessionId: string,
    capabilities: AiRuntimeCapabilitySnapshot,
  ): Promise<AiExecutionSessionBinding>;
  getRecentConnectionCheckpoints(params: RecentCheckpointsParams): Promise<
    Array<{
      sessionId: string;
      checkpoint: {
        objectPath: string;
        generation: number;
        checksum?: string;
      };
    }>
  >;
  createExecution(params: CreateExecutionParams): Promise<AiExecution>;
  getExecution(
    userId: string,
    executionId: string,
    options?: { includeLastEventSequence?: boolean },
  ): Effect.Effect<AiExecution, unknown>;
  updateExecution(params: UpdateExecutionParams): Promise<void>;
  startExecutionAttempt(
    params: StartExecutionAttemptParams,
  ): Promise<AiRuntimeEncryptedConnectionCredential>;
  commitCheckpoint(params: CommitCheckpointParams): Promise<void>;
  releaseSessionLease(params: SessionLeaseParams): Promise<void>;
  getTaskPreference(
    params: TaskPreferenceKey,
  ): Promise<AiRuntimeTaskPreference | null>;
  putTaskPreference(params: PutTaskPreferenceParams): Promise<{
    taskKind: AiExecutionRequest["taskKind"];
    connectionId: string | null;
    modelId: string | null;
    betaEnabled: boolean;
    updatedAt: string;
  }>;
  deleteTaskPreference(params: TaskPreferenceKey): Promise<void>;
  listEvents(
    userId: string,
    executionId: string,
    after: number,
  ): Effect.Effect<AiExecutionEvent[], unknown>;
  hasTerminalEventThrough(
    params: TerminalEventParams,
  ): Effect.Effect<boolean, unknown>;
  appendEvent(params: AppendEventParams): Promise<AiExecutionEvent>;
  createApproval(params: CreateApprovalParams): Promise<void>;
  decideApproval(params: DecideApprovalParams): Promise<void>;
  createArtifact(params: CreateArtifactParams): Promise<void>;
  issueMcpToken(params: IssueMcpTokenParams): Promise<string>;
  revokeMcpTokens(executionId: string): Promise<void>;
  persistChatExecution(params: PersistChatExecutionParams): Promise<void>;
}

export interface CodexSessionStateStorageInterface {
  rebaseRolloutPaths(nativeHome: string): void;
}

export interface SubscriptionCredentialWork {
  userId: string;
  connectionId: string;
  workId: string;
}

export interface SubscriptionCredentialFilesInterface {
  directory(userId: string, connectionId: string, workId: string): string;
  prepare(path: string): Promise<void>;
  persist(path: string, credential: string): Promise<void>;
  read(path: string): Promise<string>;
  syncNativeCredential(path: string, fileName: string): Promise<void>;
  /** Everything on the volume: homes of sessions and recovery files. */
  list(): Effect.Effect<SubscriptionCredentialWork[], unknown>;
  remove(path: string): Promise<void>;
}

export interface NativeStateHomeManagerInterface {
  acquire(params: {
    sessionId: string;
    checkpoint?: NativeStateCheckpoint;
    directory?: string;
    /** Ends the download of the checkpoint. */
    signal?: AbortSignal;
  }): Effect.Effect<NativeStateHomeLease, unknown>;
}

export class InvalidSubscriptionCredentialError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidSubscriptionCredentialError";
  }
}

/** The file is not complete JSON, as when a tool is still writing it. */
export class IncompleteSubscriptionCredentialError extends InvalidSubscriptionCredentialError {}
