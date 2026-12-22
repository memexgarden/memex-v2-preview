import type { SupabaseClient } from "@supabase/supabase-js";
import type {
  AiExecution,
  AiExecutionEvent,
  AiExecutionRequest,
  AiExecutionSessionBinding,
  AiRuntimeCapabilitySnapshot,
  AiRuntimeConnection,
} from "../../core/types";
import type { AiExecutionConversationTurn } from "@app/common/features/ai-runtime";
import { RuntimeEncryption } from "../../core/utils/encryption";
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

export class AiRuntimeStorage {
  private readonly database: EncryptedDatabase;

  constructor(
    private readonly db: SupabaseClient,
    private readonly encryption: RuntimeEncryption,
  ) {
    this.database = { db, encryption };
  }

  createConnection(
    params: CreateConnectionParams,
  ): Promise<AiRuntimeConnection> {
    return createConnection(this.database, params);
  }

  listConnections(userId: string): Promise<AiRuntimeConnection[]> {
    return listConnections(this.db, userId);
  }

  getTaskSelectionContext(
    params: TaskPreferenceKey,
  ): Promise<AiRuntimeTaskSelectionContext> {
    return getTaskSelectionContext(this.db, params);
  }

  decryptConnectionCredential(
    stored: AiRuntimeEncryptedConnectionCredential,
  ): AiRuntimeConnectionCredential {
    return decryptConnectionCredential(this.encryption, stored);
  }

  getConnection(
    userId: string,
    connectionId: string,
  ): Promise<AiRuntimeConnection> {
    return getConnection(this.db, userId, connectionId);
  }

  getAuthorizedConnectionOwners(
    connectionIds: string[],
  ): Promise<Map<string, string>> {
    return getAuthorizedConnectionOwners(this.db, connectionIds);
  }

  listConnectedConnections(
    afterId: string | undefined,
    limit: number,
  ): Promise<AiRuntimeConnection[]> {
    return listConnectedConnections(this.db, afterId, limit);
  }

  replaceConnectionModelCatalog(
    params: ReplaceModelCatalogParams,
  ): Promise<boolean> {
    return replaceConnectionModelCatalog(this.db, params);
  }

  getConnectionCredential(
    userId: string,
    connectionId: string,
  ): Promise<AiRuntimeConnectionCredential> {
    return getConnectionCredential(this.database, userId, connectionId);
  }

  saveSubscriptionCredential(
    params: SaveSubscriptionCredentialParams,
  ): Promise<void> {
    return saveSubscriptionCredential(this.database, params);
  }

  updateSubscriptionAuthWork(
    params: UpdateSubscriptionAuthWorkParams,
  ): Promise<number> {
    return updateSubscriptionAuthWork(this.database, params);
  }

  claimSubscriptionRefresh(
    params: ClaimSubscriptionRefreshParams,
  ): Promise<SubscriptionRefreshClaim> {
    return claimSubscriptionRefresh(this.db, params);
  }

  releaseSubscriptionRefresh(
    params: ReleaseSubscriptionRefreshParams,
  ): Promise<void> {
    return releaseSubscriptionRefresh(this.db, params);
  }

  connectCodexSubscription(
    params: ConnectCodexSubscriptionParams,
  ): Promise<AiRuntimeConnection> {
    return connectCodexSubscription(this.database, params);
  }

  requireSubscriptionReauthentication(
    params: RequireReauthenticationParams,
  ): Promise<void> {
    return requireSubscriptionReauthentication(this.db, params);
  }

  revokeConnection(userId: string, connectionId: string): Promise<void> {
    return revokeConnection(this.db, userId, connectionId);
  }

  saveOpenRouterCredential(
    params: SaveOpenRouterCredentialParams,
  ): Promise<AiRuntimeConnection> {
    return saveOpenRouterCredential(this.database, params);
  }

  setConnectionValidation(
    params: SetConnectionValidationParams,
  ): Promise<AiRuntimeConnection> {
    return setConnectionValidation(this.db, params);
  }

  createSession(
    params: SessionRequestParams,
  ): Promise<AiExecutionSessionBinding> {
    return createSession(this.db, params);
  }

  resolveConversationRestart(
    params: ResolveConversationRestartParams,
  ): Promise<ConversationRestartTarget> {
    return resolveConversationRestart(this.db, params);
  }

  restartConversation(params: RestartConversationParams): Promise<{
    session: AiExecutionSessionBinding;
    execution: AiExecution;
    created: boolean;
  }> {
    return restartConversation(this.db, params);
  }

  getExecutionIfExists(
    userId: string,
    executionId: string,
    capabilities: AiRuntimeCapabilitySnapshot,
  ): Promise<AiExecution | undefined> {
    return getExecutionIfExists(this.db, userId, executionId, capabilities);
  }

  resolveSession(
    params: SessionRequestParams,
  ): Promise<AiExecutionSessionBinding> {
    return resolveSession(this.db, params);
  }

  getThreadSessionConnectionId(
    userId: string,
    memexThreadId: string,
  ): Promise<string | undefined> {
    return getThreadSessionConnectionId(this.db, userId, memexThreadId);
  }

  listConversationTurns(
    params: ConversationTurnsParams,
  ): Promise<AiExecutionConversationTurn[]> {
    return listConversationTurns(this.db, params);
  }

  getSession(
    userId: string,
    sessionId: string,
    capabilities: AiRuntimeCapabilitySnapshot,
  ): Promise<AiExecutionSessionBinding> {
    return getSession(this.db, userId, sessionId, capabilities);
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
    return getRecentConnectionCheckpoints(this.db, params);
  }

  createExecution(params: CreateExecutionParams): Promise<AiExecution> {
    return createExecution(this.db, params);
  }

  getExecution(
    userId: string,
    executionId: string,
    options: { includeLastEventSequence?: boolean } = {},
  ): Promise<AiExecution> {
    return getExecution(this.db, userId, executionId, options);
  }

  updateExecution(params: UpdateExecutionParams): Promise<void> {
    return updateExecution(this.db, params);
  }

  startExecutionAttempt(
    params: StartExecutionAttemptParams,
  ): Promise<AiRuntimeEncryptedConnectionCredential> {
    return startExecutionAttempt(this.db, params);
  }

  commitCheckpoint(params: CommitCheckpointParams): Promise<void> {
    return commitCheckpoint(this.db, params);
  }

  releaseSessionLease(params: SessionLeaseParams): Promise<void> {
    return releaseSessionLease(this.db, params);
  }

  getTaskPreference(
    params: TaskPreferenceKey,
  ): Promise<AiRuntimeTaskPreference | null> {
    return getTaskPreference(this.db, params);
  }

  putTaskPreference(params: PutTaskPreferenceParams): Promise<{
    taskKind: AiExecutionRequest["taskKind"];
    connectionId: string | null;
    modelId: string | null;
    betaEnabled: boolean;
    updatedAt: string;
  }> {
    return putTaskPreference(this.db, params);
  }

  deleteTaskPreference(params: TaskPreferenceKey): Promise<void> {
    return deleteTaskPreference(this.db, params);
  }

  listEvents(
    userId: string,
    executionId: string,
    after: number,
  ): Promise<AiExecutionEvent[]> {
    return listEvents(this.db, userId, executionId, after);
  }

  hasTerminalEventThrough(params: TerminalEventParams): Promise<boolean> {
    return hasTerminalEventThrough(this.db, params);
  }

  appendEvent(params: AppendEventParams): Promise<AiExecutionEvent> {
    return appendEvent(this.db, params);
  }

  createApproval(params: CreateApprovalParams): Promise<void> {
    return createApproval(this.db, params);
  }

  decideApproval(params: DecideApprovalParams): Promise<void> {
    return decideApproval(this.db, params);
  }

  createArtifact(params: CreateArtifactParams): Promise<void> {
    return createArtifact(this.db, params);
  }

  issueMcpToken(params: IssueMcpTokenParams): Promise<string> {
    return issueMcpToken(this.db, params);
  }

  revokeMcpTokens(executionId: string): Promise<void> {
    return revokeMcpTokens(this.db, executionId);
  }

  persistChatExecution(params: PersistChatExecutionParams): Promise<void> {
    return persistChatExecution(this.db, params);
  }
}
