import type { AiProviderConnectionSummary } from '@app/common/features/ai-runtime'
import {
    SETTINGS_CONFIG,
    type UserSettings,
} from '@app/common/features/users/types'
import {
    applyOpenRouterCredentialStatusToSettings,
    isOpenRouterKeyStatusConnection,
    sanitizeUserSettingsForProfileCache,
} from '@app/common/features/users/settings-storage'
import { getMcpConnectedProviders } from '@app/common/features/users/mcp-connections'
import type { FunctionHandlerDeps } from '~/functions/types'
import type { OpenRouterModelSummary } from '@app/common/features/ai-chat/types'

type CurrentUserSettingsLogicDeps = {
    storage: Pick<
        FunctionHandlerDeps['storage'],
        'user' | 'openRouterCredentials' | 'settings'
    >
    services: Pick<FunctionHandlerDeps['services'], 'providerRuntime'>
    mcpRuntimeWorkflow: Pick<
        FunctionHandlerDeps['mcpRuntimeWorkflow'],
        'listActiveClientSourcesForUser'
    >
}

function isOpenRouterModelSummary(
    value: unknown,
): value is OpenRouterModelSummary {
    return (
        value != null &&
        typeof value === 'object' &&
        typeof (value as { id?: unknown }).id === 'string' &&
        typeof (value as { name?: unknown }).name === 'string'
    )
}

export class CurrentUserSettingsLogic {
    constructor(private readonly deps: CurrentUserSettingsLogicDeps) {}

    async execute(userId: string): Promise<UserSettings> {
        const [
            storedSettings,
            connections,
            mcpClientSources,
            openRouterCredential,
        ] = await Promise.all([
            this.deps.storage.user.getUserSettingsForSettingsRoute(userId),
            this.deps.services.providerRuntime?.listConnectionsForUser({
                userId,
            }) ?? [],
            this.deps.mcpRuntimeWorkflow.listActiveClientSourcesForUser(userId),
            this.deps.storage.openRouterCredentials.getCredentialStatus(userId),
        ])
        const hydratedSettings = sanitizeUserSettingsForProfileCache(
            storedSettings ?? SETTINGS_CONFIG,
        )
        const settings = applyOpenRouterCredentialStatusToSettings(
            hydratedSettings,
            openRouterCredential,
        )
        // The same catalog join as the memex_get_current_user_settings read.
        const selectedModelDetails =
            await this.deps.storage.settings.getOpenRouterShortlistDetails(
                settings.aiChat.config,
            )
        const aiProviderConnections: AiProviderConnectionSummary[] = connections
            .filter((connection) => connection.status !== 'revoked')
            .map((connection) => ({
                id: connection.id,
                provider: connection.provider,
                authMode: connection.authMode,
                status: connection.status,
            }))

        return {
            ...settings,
            mcpConnected: getMcpConnectedProviders(mcpClientSources),
            aiChat: {
                ...settings.aiChat,
                config: {
                    ...settings.aiChat.config,
                    selectedModelDetails: Array.isArray(selectedModelDetails)
                        ? (selectedModelDetails as unknown[]).filter(
                              isOpenRouterModelSummary,
                          )
                        : [],
                    aiProviderConnections: [
                        ...aiProviderConnections,
                        ...settings.aiChat.config.aiProviderConnections.filter(
                            isOpenRouterKeyStatusConnection,
                        ),
                    ],
                },
            },
        }
    }
}
