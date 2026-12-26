import type {
  AiExecution,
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
import type { BackgroundModuleRemoteInterface } from "@/features/core/live/background-worker/common";
import type { RpcCallOptions } from "@/features/web-extension-rpc/types";
import type {
  AiRuntimeApprovalDecisionInput,
  AiRuntimeSubscriptionCeremony,
  CreateAiRuntimeApiKeyConnectionInput,
  StartAiRuntimeSubscriptionInput,
  UpdateAiRuntimeTaskPreferenceInput,
} from "../services/types";

export type AiExecutionsBackgroundEvent =
  | {
      type: "executionStateChanged";
      executionId: string;
      status: AiExecution["status"];
      updatedAt: string;
    }
  | {
      type: "executionEvent";
      event: AiExecutionEvent;
    }
  | {
      type: "connectionChanged";
      connection: AiRuntimeConnection;
    }
  | {
      type: "connectionDeleted";
      connectionId: string;
    }
  | {
      type: "subscriptionChanged";
      ceremony: AiRuntimeSubscriptionCeremony;
    };

export interface AiExecutionsBackgroundRemoteInterface extends BackgroundModuleRemoteInterface<AiExecutionsBackgroundEvent> {
  resolveTaskSelection(
    taskKind: AiRuntimeTaskKind,
    selection?: { connectionId?: string; modelId?: string },
    rpcOptions?: RpcCallOptions,
  ): Promise<AiRuntimeTaskSelection>;
  listConnections(rpcOptions?: RpcCallOptions): Promise<AiRuntimeConnection[]>;
  listConnectionModels(connectionId: string): Promise<AiRuntimeModel[]>;
  /** Rediscovers the connection's models from its provider. */
  refreshConnectionModels(connectionId: string): Promise<AiRuntimeModel[]>;
  createApiKeyConnection(
    input: CreateAiRuntimeApiKeyConnectionInput,
    options?: { expectedUserId?: string },
  ): Promise<AiRuntimeConnection>;
  startSubscription(
    input: StartAiRuntimeSubscriptionInput,
  ): Promise<AiRuntimeSubscriptionCeremony>;
  getSubscription(
    ceremonyId: string,
    rpcOptions?: RpcCallOptions,
  ): Promise<AiRuntimeSubscriptionCeremony>;
  streamSubscription(
    ceremonyId: string,
    rpcOptions?: RpcCallOptions,
  ): AsyncIterableIterator<AiRuntimeSubscriptionCeremony>;
  cancelSubscription(ceremonyId: string): Promise<void>;
  submitSubscriptionCode(ceremonyId: string, code: string): Promise<void>;
  validateConnection(connectionId: string): Promise<AiRuntimeConnection>;
  deleteConnection(connectionId: string): Promise<void>;
  getTaskPreference(
    taskKind: AiRuntimeTaskKind,
  ): Promise<AiRuntimeTaskPreference | null>;
  updateTaskPreference(
    taskKind: AiRuntimeTaskKind,
    input: UpdateAiRuntimeTaskPreferenceInput,
  ): Promise<AiRuntimeTaskPreference>;
  startExecution(request: AiExecutionStartRequest): Promise<AiExecution>;
  getExecution(
    executionId: string,
    rpcOptions?: RpcCallOptions,
  ): Promise<AiExecution>;
  streamExecution(
    executionId: string,
    options?: { after?: number },
    rpcOptions?: RpcCallOptions,
  ): AsyncIterableIterator<AiExecutionEvent>;
  decideApproval(
    executionId: string,
    approvalId: string,
    input: AiRuntimeApprovalDecisionInput,
  ): Promise<void>;
  steerExecution(executionId: string, text: string): Promise<void>;
  cancelExecution(executionId: string): Promise<void>;
}

export interface ProviderSubscriptionConnectionOperation {
  result: Promise<AiRuntimeConnection | null>;
  cancel: () => void;
}

/** Signs in to an AI subscription, or takes a saved one that still works. */
export type ConnectProviderSubscription = (params: {
  aiExecutions: AiExecutionsBackgroundRemoteInterface;
  provider: AiRuntimeProvider;
  onSubscriptionRequired?: () => void;
  onCeremonyUpdate?: (ceremony: AiRuntimeSubscriptionCeremony) => void;
}) => ProviderSubscriptionConnectionOperation;
