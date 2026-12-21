import { Logic, type TaskState } from '@app/common/features/core/logic/logic'
import {
    getMcpSetupProvider,
    type McpSetupProviderId,
} from '@/features/onboarding/mcp-setup-providers'
import type { ExtUIContextType } from '@/ui-scripts/types'
import { getClientPublicEndpoints } from '@/setup/api-url'

export interface McpSetupStepLogicDependencies {
    bgModules: Pick<ExtUIContextType['bgModules'], 'settings'>
}

export type McpSetupTab = 'prompt' | 'details'

export interface McpSetupStepLogicState {
    tab: McpSetupTab
    providerId: McpSetupProviderId | null
    apiKey: string | null
    apiKeyState: TaskState
    apiKeyError: string | null
}

export class McpSetupStepLogic extends Logic<
    Pick<McpSetupStepLogicDependencies, 'bgModules'>,
    McpSetupStepLogicState
> {
    constructor(deps: Pick<McpSetupStepLogicDependencies, 'bgModules'>) {
        super({
            deps,
            initialState: {
                tab: 'prompt',
                providerId: null,
                apiKey: null,
                apiKeyState: 'pristine',
                apiKeyError: null,
            },
        })
    }

    /** The runtime config is set before the page renders and does not change. */
    readonly mcpUrl = getClientPublicEndpoints().mcpUrl

    setTab = (tab: McpSetupTab): void => {
        this.setState({ tab })
    }

    /** The text to paste into an agent: the MCP URL, and the key only for providers that send it. */
    getAgentPrompt(state: Readonly<McpSetupStepLogicState>): string {
        const intro =
            'Connect to Memex, my personal knowledge base, through its MCP server.'
        const urlLine = `MCP URL: ${this.mcpUrl}`
        const provider =
            state.providerId != null
                ? getMcpSetupProvider(state.providerId)
                : null
        if (provider?.authMode !== 'apiKey') {
            return [
                intro,
                '',
                urlLine,
                '',
                'Sign in to Memex via OAuth when the client asks you to authenticate.',
            ].join('\n')
        }
        return [
            intro,
            '',
            urlLine,
            `API key: ${state.apiKey ?? '<your Memex API key>'}`,
            '',
            'Send the API key in the X-Api-Key header of every request.',
        ].join('\n')
    }

    selectProvider = (providerId: McpSetupProviderId): void => {
        this.setState({ providerId })
        // Only providers that send the key need it; the others sign in with OAuth.
        if (
            getMcpSetupProvider(providerId).authMode === 'apiKey' &&
            this.state.apiKeyState === 'pristine'
        ) {
            void this.loadApiKey()
        }
    }

    goBack = (): void => {
        this.setState({ providerId: null })
    }

    retryLoadApiKey = (): void => {
        void this.loadApiKey()
    }

    private async loadApiKey(): Promise<void> {
        await this.executeTask('apiKey', async () => {
            try {
                const { apiKey } =
                    await this.deps.bgModules.settings.getMcpApiKey()
                // Generating rotates the key, so only do it when the user has none yet.
                if (apiKey != null) {
                    this.setState({ apiKey })
                    return
                }
            } catch (error) {
                console.error(
                    'Failed to load the MCP API key for onboarding',
                    error,
                )
                throw error
            }
            await this.requestNewApiKey()
        })
    }

    private async requestNewApiKey(): Promise<void> {
        try {
            const { apiKey } =
                await this.deps.bgModules.settings.generateMcpApiKey()
            this.setState({ apiKey })
        } catch (error) {
            console.error(
                'Failed to generate the MCP API key for onboarding',
                error,
            )
            throw error
        }
    }
}
