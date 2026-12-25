import type { Effect } from "effect";
import type {
  AiExecution,
  AiExecutionApprovalDecision,
  AiExecutionEvent,
  AiExecutionStartRequest,
  AiRuntimeTaskPreference,
  AiRuntimeTaskSelection,
  AiRuntimeTaskKind,
} from "@app/common/features/ai-runtime/services/types";
import type {
  AiRuntimeConnection,
  AiRuntimeModel,
  AiRuntimeProvider,
} from "@app/common/features/ai-runtime/types";
export type { AiRuntimeTaskPreference } from "@app/common/features/ai-runtime/services/types";

export interface AiRuntimeClientOptions {
  signal?: AbortSignal;
}

export interface AiRuntimeWriteOptions extends AiRuntimeClientOptions {
  /** Pins the request to its account, also when another one signs in. */
  accessToken?: string;
}

export interface CreateAiRuntimeApiKeyConnectionInput {
  provider: AiRuntimeProvider;
  apiKey: string;
  label?: string;
}

export interface StartAiRuntimeSubscriptionInput {
  provider: AiRuntimeProvider;
  label?: string;
}

type AiRuntimeSubscriptionCeremonyStatus =
  | "pending"
  | "waiting_for_user"
  | "completed"
  | "failed"
  | "cancelled"
  | "expired";

export interface AiRuntimeSubscriptionCeremony {
  id: string;
  provider: AiRuntimeProvider;
  status: AiRuntimeSubscriptionCeremonyStatus;
  verificationUrl?: string;
  userCode?: string;
  instructions?: string;
  connection?: AiRuntimeConnection;
  error?: string;
  createdAt: string;
  expiresAt?: string;
  updatedAt: string;
}

export interface UpdateAiRuntimeTaskPreferenceInput {
  connectionId: string | null;
  modelId?: string | null;
  betaEnabled: boolean;
}

export type AiRuntimeApprovalDecisionInput = Pick<
  AiExecutionApprovalDecision,
  "decision"
>;

export interface AiRuntimeServiceInterface {
  resolveTaskSelectionEffect(
    taskKind: AiRuntimeTaskKind,
    selection?: { connectionId?: string; modelId?: string },
    options?: AiRuntimeClientOptions,
  ): Effect.Effect<AiRuntimeTaskSelection, unknown>;
  listConnections(
    options?: AiRuntimeClientOptions,
  ): Promise<AiRuntimeConnection[]>;
  listConnectionsEffect(
    options?: AiRuntimeClientOptions,
  ): Effect.Effect<AiRuntimeConnection[], unknown>;
  listConnectionModels(
    connectionId: string,
    options?: AiRuntimeClientOptions,
  ): Promise<AiRuntimeModel[]>;
  listConnectionModelsEffect(
    connectionId: string,
    options?: AiRuntimeClientOptions,
  ): Effect.Effect<AiRuntimeModel[], unknown>;
  refreshConnectionModels(
    connectionId: string,
    options?: AiRuntimeClientOptions,
  ): Promise<AiRuntimeModel[]>;
  createApiKeyConnection(
    input: CreateAiRuntimeApiKeyConnectionInput,
    options?: AiRuntimeWriteOptions,
  ): Promise<AiRuntimeConnection>;
  startSubscription(
    input: StartAiRuntimeSubscriptionInput,
    options?: AiRuntimeClientOptions,
  ): Promise<AiRuntimeSubscriptionCeremony>;
  getSubscription(
    ceremonyId: string,
    options?: AiRuntimeClientOptions,
  ): Promise<AiRuntimeSubscriptionCeremony>;
  getSubscriptionEffect(
    ceremonyId: string,
    options?: AiRuntimeClientOptions,
  ): Effect.Effect<AiRuntimeSubscriptionCeremony, unknown>;
  streamSubscription(
    ceremonyId: string,
    options?: AiRuntimeClientOptions,
  ): Promise<AsyncIterable<AiRuntimeSubscriptionCeremony>>;
  streamSubscriptionEffect(
    ceremonyId: string,
    options?: AiRuntimeClientOptions,
  ): Effect.Effect<AsyncIterable<AiRuntimeSubscriptionCeremony>, unknown>;
  cancelSubscription(ceremonyId: string): Promise<void>;
  submitSubscriptionCode(
    ceremonyId: string,
    code: string,
    options?: AiRuntimeClientOptions,
  ): Promise<void>;
  validateConnection(connectionId: string): Promise<AiRuntimeConnection>;
  deleteConnection(connectionId: string): Promise<void>;
  getTaskPreferenceEffect(
    taskKind: AiRuntimeTaskKind,
    options?: AiRuntimeClientOptions,
  ): Effect.Effect<AiRuntimeTaskPreference | null, unknown>;
  updateTaskPreference(
    taskKind: AiRuntimeTaskKind,
    input: UpdateAiRuntimeTaskPreferenceInput,
  ): Promise<AiRuntimeTaskPreference>;
  startExecution(
    request: AiExecutionStartRequest,
    options?: AiRuntimeClientOptions,
  ): Promise<AiExecution>;
  getExecution(
    executionId: string,
    options?: AiRuntimeClientOptions,
  ): Promise<AiExecution>;
  getExecutionEffect(
    executionId: string,
    options?: AiRuntimeClientOptions,
  ): Effect.Effect<AiExecution, unknown>;
  streamExecution(
    executionId: string,
    options?: AiRuntimeClientOptions & { after?: number },
  ): Promise<AsyncIterable<AiExecutionEvent>>;
  decideApproval(
    executionId: string,
    approvalId: string,
    input: AiRuntimeApprovalDecisionInput,
  ): Promise<void>;
  steerExecution(executionId: string, text: string): Promise<void>;
  cancelExecution(executionId: string): Promise<void>;
}
