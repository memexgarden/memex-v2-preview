import type { ProviderModelCatalogStorage } from "../provider-models/storage/provider-model-catalog-storage";
import type { AiRuntimeStorage } from "../provider-state/storage/ai-runtime-storage";
import type {
  AiExecution,
  AiExecutionApprovalDecision,
  AiExecutionEventPayload,
  AiExecutionSessionBinding,
  AiExecutionStatus,
  AiRuntimeConnection,
} from "@app/common/features/ai-runtime";

export type {
  AiExecution,
  AiExecutionApprovalDecision,
  AiExecutionConversationTurn,
  AiExecutionEvent,
  AiExecutionEventPayload,
  AiExecutionRequest,
  AiExecutionResult,
  AiExecutionSessionBinding,
  AiExecutionStartRequest,
  AiExecutionStateChanges,
  AiExecutionStatus,
  AiRuntimeCapabilitySnapshot,
  AiRuntimeCitation,
  AiRuntimeCitationCanonicalizationResult,
  AiRuntimeConnection,
  AiRuntimeJsonObject,
  AiRuntimeJsonValue,
  AiRuntimeProvider,
  AiRuntimeSourcePacket,
} from "@app/common/features/ai-runtime";

interface ProviderRuntimeStorage {
  aiRuntime: AiRuntimeStorage;
  providerModelCatalog: ProviderModelCatalogStorage;
}

export interface ProviderRuntimeLogicProps<
  StorageKeys extends keyof ProviderRuntimeStorage,
> {
  storage: Pick<ProviderRuntimeStorage, StorageKeys>;
}

export interface NormalizedProviderFrame {
  events: AiExecutionEventPayload[];
  nativeSessionId?: string;
  nativeThreadId?: string;
  nativeExecutionId?: string;
  terminalStatus?: Extract<
    AiExecutionStatus,
    "completed" | "failed" | "cancelled" | "interrupted"
  >;
}

export interface RuntimeConnectionWithSecret {
  connection: AiRuntimeConnection;
  encryptedCredential: string;
}

export interface RuntimeExecutionRecord {
  execution: AiExecution;
  session?: AiExecutionSessionBinding;
}

export interface RuntimeApprovalCommand {
  executionId: string;
  decision: AiExecutionApprovalDecision;
}
