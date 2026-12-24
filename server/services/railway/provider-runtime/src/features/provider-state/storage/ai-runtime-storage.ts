import type { SupabaseClient } from "@supabase/supabase-js";
import type {
  AiExecution,
  AiExecutionEvent,
  AiExecutionRequest,
  AiExecutionSessionBinding,
  AiExecutionConversationTurn,
} from "@app/common/features/ai-runtime/services/types";
import type {
  AiRuntimeCapabilitySnapshot,
  AiRuntimeConnection,
} from "@app/common/features/ai-runtime/types";
import { RuntimeEncryption } from "../../core/utils/encryption";
import type { Effect } from "effect";
import {
  createConnection,
  decryptConnectionCredential,
  getAuthorizedConnectionOwners,
  getConnection,
  getConnectionCredential,
  listConnectedConnections,
  listConnections,
  replaceConnectionModelCatalog,
  revokeConnection,
  saveOpenRouterCredential,
  setConnectionValidation,
  type EncryptedDatabase,
} from "./connection-storage";
import {
  claimSubscriptionRefresh,
  connectCodexSubscription,
  releaseSubscriptionRefresh,
  requireSubscriptionReauthentication,
  saveSubscriptionCredential,
  updateSubscriptionAuthWork,
} from "./subscription-credential-storage";
import {
  deleteTaskPreference,
  getTaskPreference,
  getTaskSelectionContext,
  putTaskPreference,
} from "./task-preference-storage";
import type {
  AiRuntimeStorageInterface,
  AiRuntimeConnectionCredential,
  AiRuntimeEncryptedConnectionCredential,
  AiRuntimeTaskPreference,
  AiRuntimeTaskSelectionContext,
  ConversationRestartTarget,
  SubscriptionRefreshClaim,
  CreateConnectionParams,
  ReplaceModelCatalogParams,
  SaveOpenRouterCredentialParams,
  SetConnectionValidationParams,
  SaveSubscriptionCredentialParams,
  UpdateSubscriptionAuthWorkParams,
  ClaimSubscriptionRefreshParams,
  ReleaseSubscriptionRefreshParams,
  ConnectCodexSubscriptionParams,
  RequireReauthenticationParams,
  TaskPreferenceKey,
  PutTaskPreferenceParams,
  SessionRequestParams,
  ResolveConversationRestartParams,
  RestartConversationParams,
  RecentCheckpointsParams,
  CommitCheckpointParams,
  SessionLeaseParams,
  CreateExecutionParams,
  UpdateExecutionParams,
  StartExecutionAttemptParams,
  IssueMcpTokenParams,
  TerminalEventParams,
  AppendEventParams,
  CreateApprovalParams,
  DecideApprovalParams,
  CreateArtifactParams,
  ConversationTurnsParams,
  PersistChatExecutionParams,
} from "../types";
import {
  createSession,
  resolveConversationRestart,
  restartConversation,
  resolveSession,
  getThreadSessionConnectionId,
  getSession,
  getRecentConnectionCheckpoints,
  commitCheckpoint,
  releaseSessionLease,
} from "./session-storage";
import {
  getExecutionIfExists,
  createExecution,
  getExecution,
  updateExecution,
  listCancelledExecutions,
  startExecutionAttempt,
  issueMcpToken,
  revokeMcpTokens,
} from "./execution-storage";
import {
  listEvents,
  hasTerminalEventThrough,
  appendEvent,
  createApproval,
  decideApproval,
  createArtifact,
} from "./execution-event-storage";
import {
  listConversationTurns,
  persistChatExecution,
} from "./chat-thread-storage";

interface AiRuntimeStorageDeps {
  db: SupabaseClient;
  encryption: RuntimeEncryption;
}

export class AiRuntimeStorage implements AiRuntimeStorageInterface {
  constructor(private readonly deps: AiRuntimeStorageDeps) {}

  createConnection(
    params: CreateConnectionParams,
  ): Promise<AiRuntimeConnection> {
    return createConnection(this.deps, params);
  }

  listConnections(userId: string): Promise<AiRuntimeConnection[]> {
    return listConnections(this.deps.db, userId);
  }

  getTaskSelectionContext(
    params: TaskPreferenceKey,
  ): Promise<AiRuntimeTaskSelectionContext> {
    return getTaskSelectionContext(this.deps.db, params);
  }

  decryptConnectionCredential(
    stored: AiRuntimeEncryptedConnectionCredential,
  ): AiRuntimeConnectionCredential {
    return decryptConnectionCredential(this.deps.encryption, stored);
  }

  getConnection(
    userId: string,
    connectionId: string,
  ): Promise<AiRuntimeConnection> {
    return getConnection(this.deps.db, userId, connectionId);
  }

  listCancelledExecutions(executionIds: string[]): Promise<string[]> {
    return listCancelledExecutions(this.deps.db, executionIds);
  }

  getAuthorizedConnectionOwners(
    connectionIds: string[],
  ): Promise<Map<string, string>> {
    return getAuthorizedConnectionOwners(this.deps.db, connectionIds);
  }

  listConnectedConnections(
    afterId: string | undefined,
    limit: number,
  ): Promise<AiRuntimeConnection[]> {
    return listConnectedConnections(this.deps.db, afterId, limit);
  }

  replaceConnectionModelCatalog(
    params: ReplaceModelCatalogParams,
  ): Promise<boolean> {
    return replaceConnectionModelCatalog(this.deps.db, params);
  }

  getConnectionCredential(
    userId: string,
    connectionId: string,
  ): Promise<AiRuntimeConnectionCredential> {
    return getConnectionCredential(this.deps, userId, connectionId);
  }

  saveSubscriptionCredential(
    params: SaveSubscriptionCredentialParams,
  ): Promise<void> {
    return saveSubscriptionCredential(this.deps, params);
  }

  updateSubscriptionAuthWork(
    params: UpdateSubscriptionAuthWorkParams,
  ): Promise<number> {
    return updateSubscriptionAuthWork(this.deps, params);
  }

  claimSubscriptionRefresh(
    params: ClaimSubscriptionRefreshParams,
  ): Promise<SubscriptionRefreshClaim> {
    return claimSubscriptionRefresh(this.deps.db, params);
  }

  releaseSubscriptionRefresh(
    params: ReleaseSubscriptionRefreshParams,
  ): Promise<void> {
    return releaseSubscriptionRefresh(this.deps.db, params);
  }

  connectCodexSubscription(
    params: ConnectCodexSubscriptionParams,
  ): Promise<AiRuntimeConnection> {
    return connectCodexSubscription(this.deps, params);
  }

  requireSubscriptionReauthentication(
    params: RequireReauthenticationParams,
  ): Promise<void> {
    return requireSubscriptionReauthentication(this.deps.db, params);
  }

  revokeConnection(userId: string, connectionId: string): Promise<void> {
    return revokeConnection(this.deps.db, userId, connectionId);
  }

  saveOpenRouterCredential(
    params: SaveOpenRouterCredentialParams,
  ): Promise<AiRuntimeConnection> {
    return saveOpenRouterCredential(this.deps, params);
  }

  setConnectionValidation(
    params: SetConnectionValidationParams,
  ): Promise<AiRuntimeConnection> {
    return setConnectionValidation(this.deps.db, params);
  }

  createSession(
    params: SessionRequestParams,
  ): Promise<AiExecutionSessionBinding> {
    return createSession(this.deps.db, params);
  }

  resolveConversationRestart(
    params: ResolveConversationRestartParams,
  ): Promise<ConversationRestartTarget> {
    return resolveConversationRestart(this.deps.db, params);
  }

  restartConversation(params: RestartConversationParams): Promise<{
    session: AiExecutionSessionBinding;
    execution: AiExecution;
    created: boolean;
  }> {
    return restartConversation(this.deps.db, params);
  }

  getExecutionIfExists(
    userId: string,
    executionId: string,
    capabilities: AiRuntimeCapabilitySnapshot,
  ): Promise<AiExecution | undefined> {
    return getExecutionIfExists(
      this.deps.db,
      userId,
      executionId,
      capabilities,
    );
  }

  resolveSession(
    params: SessionRequestParams,
  ): Promise<AiExecutionSessionBinding> {
    return resolveSession(this.deps.db, params);
  }

  getThreadSessionConnectionId(
    userId: string,
    memexThreadId: string,
  ): Promise<string | undefined> {
    return getThreadSessionConnectionId(this.deps.db, userId, memexThreadId);
  }

  listConversationTurns(
    params: ConversationTurnsParams,
  ): Promise<AiExecutionConversationTurn[]> {
    return listConversationTurns(this.deps.db, params);
  }

  getSession(
    userId: string,
    sessionId: string,
    capabilities: AiRuntimeCapabilitySnapshot,
  ): Promise<AiExecutionSessionBinding> {
    return getSession(this.deps.db, userId, sessionId, capabilities);
  }

  getRecentConnectionCheckpoints(params: RecentCheckpointsParams): Promise<
    Array<{
      sessionId: string;
      checkpoint: {
        objectPath: string;
        generation: number;
        checksum?: string;
      };
    }>
  > {
    return getRecentConnectionCheckpoints(this.deps.db, params);
  }

  createExecution(params: CreateExecutionParams): Promise<AiExecution> {
    return createExecution(this.deps.db, params);
  }

  getExecution(
    userId: string,
    executionId: string,
    options: { includeLastEventSequence?: boolean } = {},
  ): Effect.Effect<AiExecution, unknown> {
    return getExecution(this.deps.db, userId, executionId, options);
  }

  updateExecution(params: UpdateExecutionParams): Promise<void> {
    return updateExecution(this.deps.db, params);
  }

  startExecutionAttempt(
    params: StartExecutionAttemptParams,
  ): Promise<AiRuntimeEncryptedConnectionCredential> {
    return startExecutionAttempt(this.deps.db, params);
  }

  commitCheckpoint(params: CommitCheckpointParams): Promise<void> {
    return commitCheckpoint(this.deps.db, params);
  }

  releaseSessionLease(params: SessionLeaseParams): Promise<void> {
    return releaseSessionLease(this.deps.db, params);
  }

  getTaskPreference(
    params: TaskPreferenceKey,
  ): Promise<AiRuntimeTaskPreference | null> {
    return getTaskPreference(this.deps.db, params);
  }

  putTaskPreference(params: PutTaskPreferenceParams): Promise<{
    taskKind: AiExecutionRequest["taskKind"];
    connectionId: string | null;
    modelId: string | null;
    betaEnabled: boolean;
    updatedAt: string;
  }> {
    return putTaskPreference(this.deps.db, params);
  }

  deleteTaskPreference(params: TaskPreferenceKey): Promise<void> {
    return deleteTaskPreference(this.deps.db, params);
  }

  listEvents(
    userId: string,
    executionId: string,
    after: number,
  ): Effect.Effect<AiExecutionEvent[], unknown> {
    return listEvents(this.deps.db, userId, executionId, after);
  }

  hasTerminalEventThrough(
    params: TerminalEventParams,
  ): Effect.Effect<boolean, unknown> {
    return hasTerminalEventThrough(this.deps.db, params);
  }

  appendEvent(params: AppendEventParams): Promise<AiExecutionEvent> {
    return appendEvent(this.deps.db, params);
  }

  createApproval(params: CreateApprovalParams): Promise<void> {
    return createApproval(this.deps.db, params);
  }

  decideApproval(params: DecideApprovalParams): Promise<void> {
    return decideApproval(this.deps.db, params);
  }

  createArtifact(params: CreateArtifactParams): Promise<void> {
    return createArtifact(this.deps.db, params);
  }

  issueMcpToken(params: IssueMcpTokenParams): Promise<string> {
    return issueMcpToken(this.deps.db, params);
  }

  revokeMcpTokens(executionId: string): Promise<void> {
    return revokeMcpTokens(this.deps.db, executionId);
  }

  persistChatExecution(params: PersistChatExecutionParams): Promise<void> {
    return persistChatExecution(this.deps.db, params);
  }
}
