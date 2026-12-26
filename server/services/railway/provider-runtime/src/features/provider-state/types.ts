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
  /** The database makes the ID when it is absent. */
  id?: string;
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

export interface ReplaceConnectionCredentialParams {
  userId: string;
  connectionId: string;
  /** Another credential in the row stays, because it is newer. */
  credentialIv: string;
  credential: string;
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
  /** Runs before the write, whose answer can get lost. */
  onSave?: (connectionId: string) => void;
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
  leaseToken: string;
}

export interface RenewSessionLeaseParams extends SessionLeaseParams {
  executionId: string;
  expectedGeneration: number;
}

/**
 * The session, or the chat, whose run may be abandoned. A stopped run lets new
 * runs in, so it is found only by the lease that its process left.
 */
export type AbandonedExecutionTarget = { userId: string; stopped?: true } & (
  { sessionId: string } | { memexThreadId: string }
);

/** A run whose process is dead, and the lease that lets the caller end it. */
export interface AbandonedExecution {
  execution: AiExecution;
  session: AiExecutionSessionBinding;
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
  /**
   * Keeps the event numbers of a run until `work` ends. Each part of a run that
   * publishes its events needs this, because the numbers start again after it.
   */
  duringRun<A, E>(
    executionId: string,
    work: Effect.Effect<A, E>,
  ): Effect.Effect<A, E>;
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

/**
 * The Storage of the runtime tables. Other features use a `Pick` of it. A
 * caller that stops also ends its read. A write that was sent goes on, because
 * nobody knows if the database already accepted it.
 */
export interface AiRuntimeStorageInterface {
  createConnection(
    params: CreateConnectionParams,
  ): Effect.Effect<AiRuntimeConnection, unknown>;
  listConnections(
    userId: string,
  ): Effect.Effect<AiRuntimeConnection[], unknown>;
  getTaskSelectionContext(
    params: TaskPreferenceKey,
  ): Effect.Effect<AiRuntimeTaskSelectionContext, unknown>;
  decryptConnectionCredential(
    stored: AiRuntimeEncryptedConnectionCredential,
  ): AiRuntimeConnectionCredential;
  getConnection(
    userId: string,
    connectionId: string,
  ): Effect.Effect<AiRuntimeConnection, unknown>;
  /** Which of these executions have a saved Stop. */
  listCancelledExecutions(
    executionIds: string[],
  ): Effect.Effect<string[], unknown>;
  getAuthorizedConnectionOwners(
    connectionIds: string[],
  ): Effect.Effect<Map<string, string>, unknown>;
  listConnectedConnections(
    afterId: string | undefined,
    limit: number,
  ): Effect.Effect<AiRuntimeConnection[], unknown>;
  replaceConnectionModelCatalog(
    params: ReplaceModelCatalogParams,
  ): Effect.Effect<boolean, unknown>;
  getConnectionCredential(
    userId: string,
    connectionId: string,
  ): Effect.Effect<AiRuntimeConnectionCredential, unknown>;
  replaceConnectionCredential(
    params: ReplaceConnectionCredentialParams,
  ): Effect.Effect<boolean, unknown>;
  saveSubscriptionCredential(
    params: SaveSubscriptionCredentialParams,
  ): Effect.Effect<void, unknown>;
  updateSubscriptionAuthWork(
    params: UpdateSubscriptionAuthWorkParams,
  ): Effect.Effect<number, unknown>;
  claimSubscriptionRefresh(
    params: ClaimSubscriptionRefreshParams,
  ): Effect.Effect<SubscriptionRefreshClaim, unknown>;
  releaseSubscriptionRefresh(
    params: ReleaseSubscriptionRefreshParams,
  ): Effect.Effect<void, unknown>;
  connectCodexSubscription(
    params: ConnectCodexSubscriptionParams,
  ): Effect.Effect<AiRuntimeConnection, unknown>;
  isConnectionRevoked(
    userId: string,
    connectionId: string,
  ): Effect.Effect<boolean, unknown>;
  revokeConnection(
    userId: string,
    connectionId: string,
  ): Effect.Effect<void, unknown>;
  saveOpenRouterCredential(
    params: SaveOpenRouterCredentialParams,
  ): Effect.Effect<AiRuntimeConnection, unknown>;
  setConnectionValidation(
    params: SetConnectionValidationParams,
  ): Effect.Effect<AiRuntimeConnection, unknown>;
  createSession(
    params: SessionRequestParams,
  ): Effect.Effect<AiExecutionSessionBinding, unknown>;
  resolveConversationRestart(
    params: ResolveConversationRestartParams,
  ): Effect.Effect<ConversationRestartTarget, unknown>;
  restartConversation(params: RestartConversationParams): Effect.Effect<
    {
      session: AiExecutionSessionBinding;
      execution: AiExecution;
      created: boolean;
    },
    unknown
  >;
  getExecutionIfExists(
    userId: string,
    executionId: string,
    capabilities: AiRuntimeCapabilitySnapshot,
  ): Effect.Effect<AiExecution | undefined, unknown>;
  resolveSession(
    params: SessionRequestParams,
  ): Effect.Effect<AiExecutionSessionBinding, unknown>;
  getThreadSessionConnectionId(
    userId: string,
    memexThreadId: string,
  ): Effect.Effect<string | undefined, unknown>;
  listConversationTurns(
    params: ConversationTurnsParams,
  ): Effect.Effect<AiExecutionConversationTurn[], unknown>;
  createExecution(
    params: CreateExecutionParams,
  ): Effect.Effect<AiExecution, unknown>;
  getExecution(
    userId: string,
    executionId: string,
    options?: { includeLastEventSequence?: boolean },
  ): Effect.Effect<AiExecution, unknown>;
  updateExecution(params: UpdateExecutionParams): Effect.Effect<void, unknown>;
  startExecutionAttempt(
    params: StartExecutionAttemptParams,
  ): Effect.Effect<AiRuntimeEncryptedConnectionCredential, unknown>;
  commitCheckpoint(
    params: CommitCheckpointParams,
  ): Effect.Effect<void, unknown>;
  releaseSessionLease(params: SessionLeaseParams): Effect.Effect<void, unknown>;
  renewSessionLease(
    params: RenewSessionLeaseParams,
  ): Effect.Effect<void, unknown>;
  claimAbandonedExecution(
    target: AbandonedExecutionTarget,
  ): Effect.Effect<AbandonedExecution | undefined, unknown>;
  getTaskPreference(
    params: TaskPreferenceKey,
  ): Effect.Effect<AiRuntimeTaskPreference | null, unknown>;
  putTaskPreference(params: PutTaskPreferenceParams): Effect.Effect<
    {
      taskKind: AiExecutionRequest["taskKind"];
      connectionId: string | null;
      modelId: string | null;
      betaEnabled: boolean;
      updatedAt: string;
    },
    unknown
  >;
  listEvents(
    userId: string,
    executionId: string,
    after: number,
  ): Effect.Effect<AiExecutionEvent[], unknown>;
  hasTerminalEventThrough(
    params: TerminalEventParams,
  ): Effect.Effect<boolean, unknown>;
  appendEvent(
    params: AppendEventParams,
  ): Effect.Effect<AiExecutionEvent, unknown>;
  createApproval(params: CreateApprovalParams): Effect.Effect<void, unknown>;
  decideApproval(params: DecideApprovalParams): Effect.Effect<void, unknown>;
  cancelPendingApprovals(
    userId: string,
    executionId: string,
  ): Effect.Effect<void, unknown>;
  createArtifact(params: CreateArtifactParams): Effect.Effect<void, unknown>;
  issueMcpToken(params: IssueMcpTokenParams): Effect.Effect<string, unknown>;
  revokeMcpTokens(executionId: string): Effect.Effect<void, unknown>;
  persistChatExecution(
    params: PersistChatExecutionParams,
  ): Effect.Effect<void, unknown>;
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
