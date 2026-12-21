import type { ProviderModelCatalogStorage } from './models/provider-model-catalog-storage'
import type { AiRuntimeStorage } from './storage/ai-runtime-storage'
import type {
    AiExecution,
    AiExecutionApprovalDecision,
    AiExecutionEventPayload,
    AiExecutionSessionBinding,
    AiExecutionStatus,
    AiRuntimeConnection,
} from '@app/common/features/ai-runtime'

export type {
    AiExecution,
    AiExecutionApprovalDecision,
    AiExecutionEvent,
    AiExecutionEventPayload,
    AiExecutionRequest,
    AiExecutionResult,
    AiExecutionSessionBinding,
    AiExecutionStatus,
    AiRuntimeCapabilitySnapshot,
    AiRuntimeConnection,
    AiRuntimeProvider,
} from '@app/common/features/ai-runtime'

interface ProviderRuntimeStorage {
    aiRuntime: AiRuntimeStorage
    providerModelCatalog: ProviderModelCatalogStorage
}

export interface ProviderRuntimeLogicProps<
    StorageKeys extends keyof ProviderRuntimeStorage,
> {
    storage: Pick<ProviderRuntimeStorage, StorageKeys>
}

export interface NormalizedProviderFrame {
    events: AiExecutionEventPayload[]
    nativeSessionId?: string
    nativeThreadId?: string
    nativeExecutionId?: string
    terminalStatus?: Extract<
        AiExecutionStatus,
        'completed' | 'failed' | 'cancelled' | 'interrupted'
    >
}

export interface RuntimeConnectionWithSecret {
    connection: AiRuntimeConnection
    encryptedCredential: string
}

export interface RuntimeExecutionRecord {
    execution: AiExecution
    session?: AiExecutionSessionBinding
}

export interface RuntimeApprovalCommand {
    executionId: string
    decision: AiExecutionApprovalDecision
}
