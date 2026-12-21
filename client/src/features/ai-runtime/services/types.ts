import type {
    AiExecution,
    AiExecutionApprovalDecision,
    AiExecutionEvent,
    AiExecutionStartRequest,
    AiRuntimeConnection,
    AiRuntimeModel,
    AiRuntimeProvider,
    AiRuntimeTaskPreference,
    AiRuntimeTaskSelection,
    AiRuntimeTaskKind,
} from '@app/common/features/ai-runtime'
export type { AiRuntimeTaskPreference } from '@app/common/features/ai-runtime'

export interface AiRuntimeClientOptions {
    signal?: AbortSignal
}

export interface CreateAiRuntimeApiKeyConnectionInput {
    provider: AiRuntimeProvider
    apiKey: string
    label?: string
}

export interface StartAiRuntimeSubscriptionInput {
    provider: AiRuntimeProvider
    label?: string
}

export type AiRuntimeSubscriptionCeremonyStatus =
    | 'pending'
    | 'waiting_for_user'
    | 'completed'
    | 'failed'
    | 'cancelled'
    | 'expired'

export interface AiRuntimeSubscriptionCeremony {
    id: string
    provider: AiRuntimeProvider
    status: AiRuntimeSubscriptionCeremonyStatus
    verificationUrl?: string
    userCode?: string
    instructions?: string
    connection?: AiRuntimeConnection
    error?: string
    createdAt: string
    expiresAt?: string
    updatedAt: string
}

export interface UpdateAiRuntimeTaskPreferenceInput {
    connectionId: string | null
    modelId?: string | null
    betaEnabled: boolean
}

export type AiRuntimeApprovalDecisionInput = Pick<
    AiExecutionApprovalDecision,
    'decision'
>

export interface AiRuntimeServiceInterface {
    resolveTaskSelection(
        taskKind: AiRuntimeTaskKind,
        selection?: { connectionId?: string; modelId?: string },
    ): Promise<AiRuntimeTaskSelection>
    listConnections(
        options?: AiRuntimeClientOptions,
    ): Promise<AiRuntimeConnection[]>
    listConnectionModels(
        connectionId: string,
        options?: AiRuntimeClientOptions,
    ): Promise<AiRuntimeModel[]>
    refreshConnectionModels(
        connectionId: string,
        options?: AiRuntimeClientOptions,
    ): Promise<AiRuntimeModel[]>
    createApiKeyConnection(
        input: CreateAiRuntimeApiKeyConnectionInput,
        options?: AiRuntimeClientOptions,
    ): Promise<AiRuntimeConnection>
    startSubscription(
        input: StartAiRuntimeSubscriptionInput,
        options?: AiRuntimeClientOptions,
    ): Promise<AiRuntimeSubscriptionCeremony>
    getSubscription(
        ceremonyId: string,
        options?: AiRuntimeClientOptions,
    ): Promise<AiRuntimeSubscriptionCeremony>
    streamSubscription(
        ceremonyId: string,
        options?: AiRuntimeClientOptions,
    ): Promise<AsyncIterable<AiRuntimeSubscriptionCeremony>>
    cancelSubscription(ceremonyId: string): Promise<void>
    submitSubscriptionCode(
        ceremonyId: string,
        code: string,
        options?: AiRuntimeClientOptions,
    ): Promise<void>
    validateConnection(connectionId: string): Promise<AiRuntimeConnection>
    deleteConnection(connectionId: string): Promise<void>
    getTaskPreference(
        taskKind: AiRuntimeTaskKind,
    ): Promise<AiRuntimeTaskPreference | null>
    updateTaskPreference(
        taskKind: AiRuntimeTaskKind,
        input: UpdateAiRuntimeTaskPreferenceInput,
    ): Promise<AiRuntimeTaskPreference>
    startExecution(
        request: AiExecutionStartRequest,
        options?: AiRuntimeClientOptions,
    ): Promise<AiExecution>
    getExecution(
        executionId: string,
        options?: AiRuntimeClientOptions,
    ): Promise<AiExecution>
    streamExecution(
        executionId: string,
        options?: AiRuntimeClientOptions & { after?: number },
    ): Promise<AsyncIterable<AiExecutionEvent>>
    decideApproval(
        executionId: string,
        approvalId: string,
        input: AiRuntimeApprovalDecisionInput,
    ): Promise<void>
    steerExecution(executionId: string, text: string): Promise<void>
    cancelExecution(executionId: string): Promise<void>
}
