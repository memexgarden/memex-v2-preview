import { AI_EXECUTION_SOURCE_EFFECTS_PROTOCOL_VERSION } from '@app/common/features/ai-runtime'
import { AIProviderConnectionRequiredError } from '@app/common/features/ai-runtime'
import {
    createProviderRuntimeModelSelectionValue,
    parseProviderRuntimeModelSelectionValue,
} from '@app/common/features/ai-runtime/model-selection'
import { AI_RUNTIME_PROVIDER_DEFAULT_MODEL_ID } from '@app/common/features/ai-runtime/providers'
import { generateUUID } from '@app/common/utils/generate-uuid'
import type { BackendServicesModules } from '../../../services/types'
import { drainAiExecutionStream } from '../services'
import type {
    ProviderRuntimeTaskInput,
    ProviderRuntimeTaskResult,
    ProviderRuntimeTaskWorkflow,
} from '../types'

export class ProviderRuntimeTaskLogic implements ProviderRuntimeTaskWorkflow {
    constructor(
        private readonly deps: {
            services: Pick<BackendServicesModules, 'providerRuntime'>
        },
    ) {}

    /**
     * Executes an AI feature through the user's connected provider. Connection
     * selection is owned by provider-runtime so feature code remains provider
     * agnostic. Provider/auth/quota failures are surfaced and never fall back to a
     * Memex-funded model.
     */
    async executeProviderRuntimeTask(
        params: ProviderRuntimeTaskInput,
    ): Promise<ProviderRuntimeTaskResult> {
        const { providerRuntime } = this.deps.services
        if (!providerRuntime) {
            throw new Error('Provider runtime service is not configured')
        }
        const connectionId = params.connectionId?.trim() || undefined
        let metadata = params.metadata
        if (params.requiredProvider) {
            metadata = {
                ...metadata,
                model: createProviderRuntimeModelSelectionValue(
                    params.requiredProvider,
                    typeof metadata?.model === 'string'
                        ? (parseProviderRuntimeModelSelectionValue(
                              metadata.model,
                          )?.modelId ?? metadata.model)
                        : AI_RUNTIME_PROVIDER_DEFAULT_MODEL_ID,
                ),
            }
        }

        const executionId = generateUUID()
        const stream = await providerRuntime.executeTaskForUser({
            userId: params.userId,
            userJwt: params.userJwt,
            signal: params.signal,
            request: {
                version: 1,
                sourceEffectsProtocolVersion:
                    AI_EXECUTION_SOURCE_EFFECTS_PROTOCOL_VERSION,
                executionId,
                userId: params.userId,
                ...(!params.requiredProvider && connectionId
                    ? { connectionId }
                    : {}),
                taskKind: params.taskKind,
                input: { type: 'text', text: params.input },
                instructionProfile: params.instructionProfile,
                sourcePackets: params.sourcePackets ?? [],
                workspace: { files: [] },
                toolPolicy:
                    params.toolPolicy ??
                    ({ approval: 'never', deniedToolNames: ['*'] } as const),
                mcpPolicy: { memexGatewayEnabled: false, servers: [] },
                resultContract: params.resultContract ?? { type: 'text' },
                metadata,
            },
        })
        const result = await drainAiExecutionStream(stream)
        if (result.error) {
            if (
                result.error.code === 'authentication_required' ||
                result.error.code === 'credentials_invalid'
            ) {
                throw new AIProviderConnectionRequiredError(
                    result.error.message,
                )
            }
            throw new Error(result.error.message)
        }
        if (result.blockedStatus) {
            throw new Error(
                `Provider-native ${params.taskKind} paused in ${result.blockedStatus}`,
            )
        }
        if (result.status !== 'completed' || !result.result) {
            throw new Error(
                `Provider-native ${params.taskKind} did not complete`,
            )
        }
        if (
            (params.resultContract?.type ?? 'text') === 'text' &&
            !result.outputText?.trim()
        ) {
            throw new Error(
                `Provider-native ${params.taskKind} returned an empty text result`,
            )
        }

        return {
            executionId,
            outputText: result.outputText,
            structuredResult: result.structuredResult,
        }
    }
}
