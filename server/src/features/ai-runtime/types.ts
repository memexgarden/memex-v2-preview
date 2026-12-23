import type {
  AiExecutionInstructionProfile,
  AiExecutionResultContract,
  AiRuntimeTaskKind,
  AiRuntimeToolPolicy,
} from "@app/common/features/ai-runtime/services/types";
import type {
  AiRuntimeJsonObject,
  AiRuntimeProvider,
  AiRuntimeSourcePacket,
} from "@app/common/features/ai-runtime/types";

export interface ProviderRuntimeTaskInput {
  userId: string;
  userJwt?: string;
  taskKind: AiRuntimeTaskKind;
  input: string;
  instructionProfile: AiExecutionInstructionProfile;
  resultContract?: AiExecutionResultContract;
  sourcePackets?: AiRuntimeSourcePacket[];
  metadata?: AiRuntimeJsonObject;
  toolPolicy?: AiRuntimeToolPolicy;
  requiredProvider?: AiRuntimeProvider;
  connectionId?: string;
  signal?: AbortSignal;
}

export interface ProviderRuntimeTaskResult {
  outputText?: string;
  structuredResult?: unknown;
  executionId?: string;
}

export interface ProviderRuntimeTaskWorkflow {
  executeProviderRuntimeTask(
    params: ProviderRuntimeTaskInput,
  ): Promise<ProviderRuntimeTaskResult>;
}
