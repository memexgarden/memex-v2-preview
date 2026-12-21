import type {
    ModelCreditActivity,
    ModelCreditBalance,
    OpenRouterCredentialStatus,
} from '@app/common/features/entitlements/ai-billing'
import { requireProviderRuntimeService } from '@app/common/features/ai-runtime/provider-runtime-service'
import type { BackendServicesModules } from '../../../services/types'
import type { BackendStorageModules } from '../../../storage/types'
import { balanceFromRow } from './storage-results'
import { AiProviderGatewayError } from './provider-gateway-contract'
import {
    applyOpenRouterCredentialStatusToSettings,
    sanitizeUserSettingsForProfileCache,
} from '@app/common/features/users/settings-storage'
import type {
    OpenRouterKeyAction,
    OpenRouterKeyChangeResult,
} from '../../../functions/types'

function isRejectedOpenRouterKeyError(error: unknown): boolean {
    const message = error instanceof Error ? error.message : String(error)
    return /rejected the (?:supplied|provided) (?:api )?key/i.test(message)
}

export class AiBillingLogic {
    constructor(
        private readonly deps: {
            storage: Pick<
                BackendStorageModules,
                'aiBilling' | 'user' | 'openRouterCredentials'
            >
            services: Pick<BackendServicesModules, 'providerRuntime'>
        },
    ) {}

    async getModelCreditBalance(
        userId: string,
    ): Promise<{ balance: ModelCreditBalance }> {
        return {
            balance: balanceFromRow(
                await this.deps.storage.aiBilling.getModelCreditBalance(userId),
            ),
        }
    }

    async getModelCreditActivity(userId: string): Promise<{
        activity: ModelCreditActivity
    }> {
        return {
            activity:
                await this.deps.storage.aiBilling.getModelCreditActivity(
                    userId,
                ),
        }
    }

    async setOpenRouterCredential(input: {
        apiKey?: string
        userId: string
    }): Promise<{ credential: OpenRouterCredentialStatus }> {
        const { userId } = input
        const apiKey = input.apiKey?.trim()
        if (!apiKey) {
            throw new AiProviderGatewayError(
                'provider_key_invalid',
                'An OpenRouter API key is required',
                400,
            )
        }

        const credentials = this.deps.storage.openRouterCredentials
        // The edge bundle contains only the services that code names directly.
        const providerRuntime = requireProviderRuntimeService({
            providerRuntime: this.deps.services.providerRuntime,
        })
        const billingCredential = await credentials.prepareCredential(apiKey)
        try {
            await providerRuntime.createApiKeyConnectionForUser({
                userId,
                provider: 'openrouter',
                apiKey,
                billingCredential,
            })
        } catch (error) {
            if (isRejectedOpenRouterKeyError(error)) {
                throw new AiProviderGatewayError(
                    'provider_key_invalid',
                    'OpenRouter rejected the provided key',
                    400,
                )
            }
            throw error
        }

        return { credential: await credentials.getCredentialStatus(userId) }
    }

    async deleteOpenRouterCredential(userId: string): Promise<{
        credential: OpenRouterCredentialStatus
    }> {
        const credentials = this.deps.storage.openRouterCredentials
        await credentials.removeCredential(userId)
        return { credential: await credentials.getCredentialStatus(userId) }
    }

    async getOpenRouterCredentialStatus(params: {
        userId: string
        signal: AbortSignal
    }): Promise<{ credential: OpenRouterCredentialStatus }> {
        return {
            credential:
                await this.deps.storage.openRouterCredentials.getCredentialStatus(
                    params.userId,
                ),
        }
    }

    async manageOpenRouterKey(
        input: OpenRouterKeyAction & { userId: string },
    ): Promise<OpenRouterKeyChangeResult> {
        const { userId } = input
        let credential: OpenRouterCredentialStatus
        try {
            credential =
                input.action === 'save'
                    ? (
                          await this.setOpenRouterCredential({
                              userId,
                              apiKey: input.openRouterApiKey,
                          })
                      ).credential
                    : (await this.deleteOpenRouterCredential(userId)).credential
        } catch (error) {
            if (error instanceof AiProviderGatewayError) {
                return { error }
            }
            throw error
        }

        const settings =
            await this.deps.storage.user.getUserSettingsForSettingsRoute(userId)
        if (!settings) {
            throw new Error('Settings save failed')
        }

        return {
            settings: applyOpenRouterCredentialStatusToSettings(
                sanitizeUserSettingsForProfileCache(settings),
                credential,
            ),
        }
    }
}
