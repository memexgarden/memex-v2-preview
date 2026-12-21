import { Logic } from '@app/common/features/core/logic/logic'
import type { AiRuntimeTaskKind } from '@app/common/features/ai-runtime'
import { AI_RUNTIME_PROVIDER_DEFAULT_MODEL_ID } from '@app/common/features/ai-runtime/providers'
import {
    createProviderRuntimeModelSelectionValue,
    parseProviderRuntimeModelSelectionValue,
} from '@app/common/features/ai-runtime/model-selection'
import type { AiRuntimeStorage } from '../storage/ai-runtime-storage'

interface TaskPreferenceDeps {
    storage: Pick<
        AiRuntimeStorage,
        'getConnection' | 'getTaskPreference' | 'putTaskPreference'
    >
}

export class TaskPreferenceLogic extends Logic<
    TaskPreferenceDeps,
    Record<string, never>
> {
    constructor(deps: TaskPreferenceDeps) {
        super({ deps, initialState: {} })
    }

    get(params: { userId: string; taskKind: AiRuntimeTaskKind }) {
        return this.deps.storage.getTaskPreference(params)
    }

    async put(params: {
        userId: string
        taskKind: AiRuntimeTaskKind
        body: {
            connectionId?: string | null
            modelId?: string | null
            betaEnabled?: boolean
        }
    }) {
        const { userId, taskKind, body } = params
        const legacyConnection = body.connectionId
            ? await this.deps.storage.getConnection(userId, body.connectionId)
            : null
        const parsedModel =
            typeof body.modelId === 'string'
                ? parseProviderRuntimeModelSelectionValue(body.modelId)
                : null
        const modelId =
            body.modelId === undefined && !legacyConnection
                ? undefined
                : body.modelId === null && !legacyConnection
                  ? null
                  : parsedModel?.provider
                    ? body.modelId
                    : legacyConnection
                      ? createProviderRuntimeModelSelectionValue(
                            legacyConnection.provider,
                            parsedModel?.modelId ??
                                body.modelId?.trim() ??
                                AI_RUNTIME_PROVIDER_DEFAULT_MODEL_ID,
                        )
                      : body.modelId
        return this.deps.storage.putTaskPreference({
            userId: userId,
            taskKind,
            connectionId: null,
            modelId:
                modelId === undefined
                    ? undefined
                    : typeof modelId === 'string' && modelId.trim()
                      ? modelId.trim()
                      : null,
            betaEnabled: body.betaEnabled === true,
        })
    }
}
