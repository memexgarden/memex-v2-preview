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
  replaceConnectionCredential,
  isConnectionRevoked,
  revokeConnection,
  saveOpenRouterCredential,
  setConnectionValidation,
  type EncryptedDatabase,
} from "./connection-storage";
import {
  claimSubscriptionRefresh,
  connectCodexSubscription,
  releaseSubscriptionRefresh,
  saveSubscriptionCredential,
  updateSubscriptionAuthWork,
} from "./subscription-credential-storage";
import {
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
  ReplaceConnectionCredentialParams,
  ReplaceModelCatalogParams,
  SaveOpenRouterCredentialParams,
  SetConnectionValidationParams,
  SaveSubscriptionCredentialParams,
  UpdateSubscriptionAuthWorkParams,
  ClaimSubscriptionRefreshParams,
  ReleaseSubscriptionRefreshParams,
  ConnectCodexSubscriptionParams,
  TaskPreferenceKey,
  PutTaskPreferenceParams,
  SessionRequestParams,
  ResolveConversationRestartParams,
  RestartConversationParams,
  CommitCheckpointParams,
  SessionLeaseParams,
  RenewSessionLeaseParams,
  AbandonedExecution,
  AbandonedExecutionTarget,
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
  commitCheckpoint,
  releaseSessionLease,
} from "./session-storage";
import {
  claimAbandonedExecution,
  renewSessionLease,
} from "./abandoned-execution-storage";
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
  cancelPendingApprovals,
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
  ): Effect.Effect<AiRuntimeConnection, unknown> {
    return createConnection(this.deps, params);
  }

  listConnections(
    userId: string,
  ): Effect.Effect<AiRuntimeConnection[], unknown> {
    return listConnections(this.deps.db, userId);
  }

  getTaskSelectionContext(
    params: TaskPreferenceKey,
  ): Effect.Effect<AiRuntimeTaskSelectionContext, unknown> {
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
  ): Effect.Effect<AiRuntimeConnection, unknown> {
    return getConnection(this.deps.db, userId, connectionId);
  }

  listCancelledExecutions(
    executionIds: string[],
  ): Effect.Effect<string[], unknown> {
    return listCancelledExecutions(this.deps.db, executionIds);
  }

  getAuthorizedConnectionOwners(
    connectionIds: string[],
  ): Effect.Effect<Map<string, string>, unknown> {
    return getAuthorizedConnectionOwners(this.deps.db, connectionIds);
  }

  listConnectedConnections(
    afterId: string | undefined,
    limit: number,
  ): Effect.Effect<AiRuntimeConnection[], unknown> {
    return listConnectedConnections(this.deps.db, afterId, limit);
  }

  replaceConnectionModelCatalog(
    params: ReplaceModelCatalogParams,
  ): Effect.Effect<boolean, unknown> {
    return replaceConnectionModelCatalog(this.deps.db, params);
  }

  getConnectionCredential(
    userId: string,
    connectionId: string,
  ): Effect.Effect<AiRuntimeConnectionCredential, unknown> {
    return getConnectionCredential(this.deps, userId, connectionId);
  }

  replaceConnectionCredential(
    params: ReplaceConnectionCredentialParams,
  ): Effect.Effect<boolean, unknown> {
    return replaceConnectionCredential(this.deps, params);
  }

  saveSubscriptionCredential(
    params: SaveSubscriptionCredentialParams,
  ): Effect.Effect<void, unknown> {
    return saveSubscriptionCredential(this.deps, params);
  }

  updateSubscriptionAuthWork(
    params: UpdateSubscriptionAuthWorkParams,
  ): Effect.Effect<number, unknown> {
    return updateSubscriptionAuthWork(this.deps, params);
  }

  claimSubscriptionRefresh(
    params: ClaimSubscriptionRefreshParams,
  ): Effect.Effect<SubscriptionRefreshClaim, unknown> {
    return claimSubscriptionRefresh(this.deps.db, params);
  }

  releaseSubscriptionRefresh(
    params: ReleaseSubscriptionRefreshParams,
  ): Effect.Effect<void, unknown> {
    return releaseSubscriptionRefresh(this.deps.db, params);
  }

  connectCodexSubscription(
    params: ConnectCodexSubscriptionParams,
  ): Effect.Effect<AiRuntimeConnection, unknown> {
    return connectCodexSubscription(this.deps, params);
  }

  isConnectionRevoked(
    userId: string,
    connectionId: string,
  ): Effect.Effect<boolean, unknown> {
    return isConnectionRevoked(this.deps.db, userId, connectionId);
  }

  revokeConnection(
    userId: string,
    connectionId: string,
  ): Effect.Effect<void, unknown> {
    return revokeConnection(this.deps.db, userId, connectionId);
  }

  saveOpenRouterCredential(
    params: SaveOpenRouterCredentialParams,
  ): Effect.Effect<AiRuntimeConnection, unknown> {
    return saveOpenRouterCredential(this.deps, params);
  }

  setConnectionValidation(
    params: SetConnectionValidationParams,
  ): Effect.Effect<AiRuntimeConnection, unknown> {
    return setConnectionValidation(this.deps.db, params);
  }

  createSession(
    params: SessionRequestParams,
  ): Effect.Effect<AiExecutionSessionBinding, unknown> {
    return createSession(this.deps.db, params);
  }

  resolveConversationRestart(
    params: ResolveConversationRestartParams,
  ): Effect.Effect<ConversationRestartTarget, unknown> {
    return resolveConversationRestart(this.deps.db, params);
  }

  restartConversation(params: RestartConversationParams): Effect.Effect<
    {
      session: AiExecutionSessionBinding;
      execution: AiExecution;
      created: boolean;
    },
    unknown
  > {
    return restartConversation(this.deps.db, params);
  }

  getExecutionIfExists(
    userId: string,
    executionId: string,
    capabilities: AiRuntimeCapabilitySnapshot,
  ): Effect.Effect<AiExecution | undefined, unknown> {
    return getExecutionIfExists(
      this.deps.db,
      userId,
      executionId,
      capabilities,
    );
  }

  resolveSession(
    params: SessionRequestParams,
  ): Effect.Effect<AiExecutionSessionBinding, unknown> {
    return resolveSession(this.deps.db, params);
  }

  getThreadSessionConnectionId(
    userId: string,
    memexThreadId: string,
  ): Effect.Effect<string | undefined, unknown> {
    return getThreadSessionConnectionId(this.deps.db, userId, memexThreadId);
  }

  listConversationTurns(
    params: ConversationTurnsParams,
  ): Effect.Effect<AiExecutionConversationTurn[], unknown> {
    return listConversationTurns(this.deps.db, params);
  }

  createExecution(
    params: CreateExecutionParams,
  ): Effect.Effect<AiExecution, unknown> {
    return createExecution(this.deps.db, params);
  }

  getExecution(
    userId: string,
    executionId: string,
    options: { includeLastEventSequence?: boolean } = {},
  ): Effect.Effect<AiExecution, unknown> {
    return getExecution(this.deps.db, userId, executionId, options);
  }

  updateExecution(params: UpdateExecutionParams): Effect.Effect<void, unknown> {
    return updateExecution(this.deps.db, params);
  }

  startExecutionAttempt(
    params: StartExecutionAttemptParams,
  ): Effect.Effect<AiRuntimeEncryptedConnectionCredential, unknown> {
    return startExecutionAttempt(this.deps.db, params);
  }

  commitCheckpoint(
    params: CommitCheckpointParams,
  ): Effect.Effect<void, unknown> {
    return commitCheckpoint(this.deps.db, params);
  }

  releaseSessionLease(
    params: SessionLeaseParams,
  ): Effect.Effect<void, unknown> {
    return releaseSessionLease(this.deps.db, params);
  }

  renewSessionLease(
    params: RenewSessionLeaseParams,
  ): Effect.Effect<void, unknown> {
    return renewSessionLease(this.deps.db, params);
  }

  claimAbandonedExecution(
    target: AbandonedExecutionTarget,
  ): Effect.Effect<AbandonedExecution | undefined, unknown> {
    return claimAbandonedExecution(this.deps.db, target);
  }

  getTaskPreference(
    params: TaskPreferenceKey,
  ): Effect.Effect<AiRuntimeTaskPreference | null, unknown> {
    return getTaskPreference(this.deps.db, params);
  }

  putTaskPreference(params: PutTaskPreferenceParams): Effect.Effect<
    {
      taskKind: AiExecutionRequest["taskKind"];
      connectionId: string | null;
      modelId: string | null;
      betaEnabled: boolean;
      updatedAt: string;
    },
    unknown
  > {
    return putTaskPreference(this.deps.db, params);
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

  appendEvent(
    params: AppendEventParams,
  ): Effect.Effect<AiExecutionEvent, unknown> {
    return appendEvent(this.deps.db, params);
  }

  createApproval(params: CreateApprovalParams): Effect.Effect<void, unknown> {
    return createApproval(this.deps.db, params);
  }

  decideApproval(params: DecideApprovalParams): Effect.Effect<void, unknown> {
    return decideApproval(this.deps.db, params);
  }

  cancelPendingApprovals(
    userId: string,
    executionId: string,
  ): Effect.Effect<void, unknown> {
    return cancelPendingApprovals(this.deps.db, userId, executionId);
  }

  createArtifact(params: CreateArtifactParams): Effect.Effect<void, unknown> {
    return createArtifact(this.deps.db, params);
  }

  issueMcpToken(params: IssueMcpTokenParams): Effect.Effect<string, unknown> {
    return issueMcpToken(this.deps.db, params);
  }

  revokeMcpTokens(executionId: string): Effect.Effect<void, unknown> {
    return revokeMcpTokens(this.deps.db, executionId);
  }

  persistChatExecution(
    params: PersistChatExecutionParams,
  ): Effect.Effect<void, unknown> {
    return persistChatExecution(this.deps.db, params);
  }
}
