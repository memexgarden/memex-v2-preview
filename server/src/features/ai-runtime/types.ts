import type {
    AiExecutionInstructionProfile,
    AiExecutionResultContract,
    AiRuntimeJsonObject,
    AiRuntimeProvider,
    AiRuntimeSourcePacket,
    AiRuntimeTaskKind,
    AiRuntimeToolPolicy,
} from '@app/common/features/ai-runtime'

export interface ProviderRuntimeTaskInput {
    userId: string
    userJwt?: string
    taskKind: AiRuntimeTaskKind
    input: string
    instructionProfile: AiExecutionInstructionProfile
    resultContract?: AiExecutionResultContract
    sourcePackets?: AiRuntimeSourcePacket[]
    metadata?: AiRuntimeJsonObject
    toolPolicy?: AiRuntimeToolPolicy
    requiredProvider?: AiRuntimeProvider
    connectionId?: string
    signal?: AbortSignal
}

export interface ProviderRuntimeTaskResult {
    outputText?: string
    structuredResult?: unknown
    executionId?: string
}

export interface ProviderRuntimeTaskWorkflow {
    executeProviderRuntimeTask(
        params: ProviderRuntimeTaskInput,
    ): Promise<ProviderRuntimeTaskResult>
}
