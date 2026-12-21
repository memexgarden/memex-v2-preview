import { Logic } from '@app/common/features/core/logic/logic'
import { createProviderRuntimeModelSelectionValue } from '@app/common/features/ai-runtime/model-selection'
import { AI_RUNTIME_PROVIDER_DEFAULT_MODEL_ID } from '@app/common/features/ai-runtime/providers'
import { generateUUID } from '@app/common/utils/generate-uuid'
import { SETTINGS_CONFIG } from '@app/common/features/users/types'
import type { ExtUIContextType } from '@/ui-scripts/types'
import { MEMEX_CODEX_PLUGIN_INSTALL_PROMPT } from '@/features/dashboard/codex-plugin-install-url'
import { MEMEX_CLAUDE_PLUGIN_INSTALL_PROMPT } from '@/features/dashboard/claude-plugin-install-url'
import { MEMEX_GROK_PLUGIN_INSTALL_PROMPT } from '@/features/dashboard/grok-plugin-install-url'
import type { AiRuntimeSubscriptionCeremony } from '@/features/ai-runtime/services/types'
import { copyTextToClipboard } from '@/utils/clipboard'
import {
    buildExternalAgentLaunchUrl,
    type ExternalAgentLaunchTarget,
} from '../../logic'
import {
    connectProviderSubscription,
    type ProviderSubscriptionConnectionOperation,
} from '@/features/ai-runtime/logic/connect-provider-subscription'

const PLUGIN_CONNECTION_POLL_INTERVAL_MS = 1_500

export type AgentPluginId = 'chatgpt' | 'claude' | 'grok'
export interface AgentPluginLaunchContext {
    target: ExternalAgentLaunchTarget
    window: Window | null
}
export type AgentPluginSetupStep =
    | 'select-provider'
    | 'oauth-code'
    | 'oauth-waiting'
    | 'choose-destination'
    | 'plugin-waiting'
    | 'complete'
export type AgentPluginConnectionState =
    | 'idle'
    | 'connecting'
    | 'started'
    | 'error'

export interface AgentPluginSetupLogicDependencies {
    context: ExtUIContextType
    source: 'onboarding' | 'dashboard-ask'
    initialAgentPlugin?: AgentPluginId
    initialAgentConnectionEstablished?: boolean
    useExternalAppSetupForGrok?: boolean
    /** Finishes after the AI subscription sign-in, without the plugin steps. */
    subscriptionOnly?: boolean
    onConnected?: (
        agentPlugin: AgentPluginId,
        launchContext?: AgentPluginLaunchContext,
    ) => void
}

export interface AgentPluginSetupLogicState {
    selectedAgentPlugin: AgentPluginId | null
    step: AgentPluginSetupStep
    connectionState: AgentPluginConnectionState
    connectionError: string | null
    subscriptionCeremony: AiRuntimeSubscriptionCeremony | null
    claudeAuthorizationCode: string
    claudeCodeSubmissionState: 'idle' | 'submitting' | 'submitted'
    isSupportedContentOpen: boolean
}

type CurrentUser = NonNullable<ExtUIContextType['globalState']['user']>

export type AgentPluginSetupLogicIdentityDependencies = Record<never, never>
export type AgentPluginSetupLogicProps = AgentPluginSetupLogicDependencies

export class AgentPluginSetupLogic extends Logic<
    AgentPluginSetupLogicIdentityDependencies & {
        initialInputs: AgentPluginSetupLogicProps
    },
    AgentPluginSetupLogicState
> {
    private authAttemptId = 0
    private pluginInstallAttemptId = 0
    private activeSubscriptionOperation: ProviderSubscriptionConnectionOperation | null =
        null

    constructor(
        deps: AgentPluginSetupLogicIdentityDependencies & {
            initialInputs: AgentPluginSetupLogicProps
        },
    ) {
        const props = deps.initialInputs
        const selectedAgentPlugin = props.initialAgentPlugin ?? null
        const connectionEstablished =
            selectedAgentPlugin != null &&
            props.initialAgentConnectionEstablished === true
        super({
            deps,
            initialState: {
                selectedAgentPlugin,
                step: connectionEstablished
                    ? 'choose-destination'
                    : selectedAgentPlugin
                      ? 'oauth-code'
                      : 'select-provider',
                connectionState: connectionEstablished
                    ? 'started'
                    : selectedAgentPlugin
                      ? 'connecting'
                      : 'idle',
                connectionError: null,
                subscriptionCeremony: null,
                claudeAuthorizationCode: '',
                claudeCodeSubmissionState: 'idle',
                isSupportedContentOpen: false,
            },
        })
    }

    protected async onInitialize(): Promise<void> {
        if (
            this.currentInputs.initialAgentPlugin &&
            !this.currentInputs.initialAgentConnectionEstablished
        ) {
            this.beginOAuth(this.currentInputs.initialAgentPlugin)
        }
    }

    protected async onCleanup(): Promise<void> {
        this.cancelActiveOAuth()
        this.pluginInstallAttemptId += 1
    }

    private get currentUser(): CurrentUser | null {
        return this.currentInputs.context.globalState.user ?? null
    }

    selectAgentPlugin = (selectedAgentPlugin: AgentPluginId): void => {
        this.beginOAuth(selectedAgentPlugin)
    }

    retryLogin = (): void => {
        const selectedAgentPlugin = this.state.selectedAgentPlugin
        if (!selectedAgentPlugin) return
        this.beginOAuth(selectedAgentPlugin)
    }

    continueSubscriptionLogin = async (): Promise<void> => {
        const ceremony = this.state.subscriptionCeremony
        if (
            !ceremony?.verificationUrl ||
            (!ceremony.userCode && ceremony.provider !== 'claude')
        ) {
            return
        }

        const attemptId = this.authAttemptId
        const copyPromise =
            ceremony.provider !== 'claude' && ceremony.userCode
                ? copyTextToClipboard(
                      this.currentInputs.context.services.clipboard,
                      ceremony.userCode,
                  )
                : Promise.resolve()
        const loginWindow = window.open('about:blank', '_blank')
        if (!loginWindow) {
            await copyPromise.catch(() => undefined)
            this.setState({
                connectionState: 'error',
                connectionError:
                    'Allow pop-ups for Memex, then press Continue again.',
            })
            return
        }
        loginWindow.opener = null

        try {
            await copyPromise
        } catch {
            loginWindow.close()
            if (!this.isCurrentAuthAttempt(attemptId)) return
            this.setState({
                connectionState: 'error',
                connectionError:
                    'The code could not be copied automatically. Copy the code above, then try again.',
            })
            return
        }

        if (!this.isCurrentAuthAttempt(attemptId)) {
            loginWindow.close()
            return
        }

        loginWindow.location.replace(ceremony.verificationUrl)
        this.setState({
            step: 'oauth-waiting',
            connectionState: 'connecting',
            connectionError: null,
        })
    }

    setClaudeAuthorizationCode = (claudeAuthorizationCode: string): void => {
        this.setState({ claudeAuthorizationCode })
    }

    submitClaudeAuthorizationCode = async (): Promise<void> => {
        const ceremony = this.state.subscriptionCeremony
        const code = this.state.claudeAuthorizationCode.trim()
        if (
            ceremony?.provider !== 'claude' ||
            ceremony.status !== 'waiting_for_user' ||
            !code ||
            this.state.claudeCodeSubmissionState !== 'idle'
        ) {
            return
        }

        const attemptId = this.authAttemptId
        this.setState({
            claudeCodeSubmissionState: 'submitting',
            connectionError: null,
        })
        try {
            await this.currentInputs.context.bgModules.aiExecutions.submitSubscriptionCode(
                ceremony.id,
                code,
            )
            if (!this.isCurrentAuthAttempt(attemptId)) return
            this.setState({
                claudeAuthorizationCode: '',
                claudeCodeSubmissionState: 'submitted',
            })
        } catch (error) {
            if (!this.isCurrentAuthAttempt(attemptId)) return
            this.currentInputs.context.bgModules.errorHandling.events.emitDetached(
                {
                    type: 'captureError',
                    error,
                    options: {
                        context: 'agent-plugin-setup-submit-code',
                        errorClass: 'yellow',
                    },
                },
            )
            this.setState({
                claudeCodeSubmissionState: 'idle',
                connectionError:
                    error instanceof Error ? error.message : String(error),
            })
        }
    }

    resetSelection = (): void => {
        this.cancelActiveOAuth()
        this.pluginInstallAttemptId += 1
        this.setState({
            selectedAgentPlugin: null,
            step: 'select-provider',
            connectionState: 'idle',
            connectionError: null,
            subscriptionCeremony: null,
            claudeAuthorizationCode: '',
            claudeCodeSubmissionState: 'idle',
        })
    }

    returnToDestinationSelection = (): void => {
        this.pluginInstallAttemptId += 1
        this.setState({
            step: 'choose-destination',
            connectionState: 'idle',
            connectionError: null,
        })
    }

    connectWebApp = (): void => {
        this.startExternalPluginInstall('web')
    }

    connectDesktopApp = (): void => {
        this.startExternalPluginInstall('desktop')
    }

    skipPluginSetup = (): void => {
        const selectedAgentPlugin = this.state.selectedAgentPlugin
        if (!selectedAgentPlugin) return

        this.pluginInstallAttemptId += 1
        this.finishSetup(selectedAgentPlugin)
    }

    openSupportedContent = (): void => {
        this.setState({ isSupportedContentOpen: true })
    }

    closeSupportedContent = (): void => {
        this.setState({ isSupportedContentOpen: false })
    }

    private beginOAuth(selectedAgentPlugin: AgentPluginId): void {
        this.cancelActiveOAuth()
        this.pluginInstallAttemptId += 1

        const attemptId = this.authAttemptId
        this.setState({
            selectedAgentPlugin,
            step: 'oauth-code',
            connectionState: 'connecting',
            connectionError: null,
            subscriptionCeremony: null,
            claudeAuthorizationCode: '',
            claudeCodeSubmissionState: 'idle',
        })
        void this.connectAgentPluginInBackground(selectedAgentPlugin, attemptId)
    }

    private cancelActiveOAuth(): void {
        this.authAttemptId += 1
        this.activeSubscriptionOperation?.cancel()
        this.activeSubscriptionOperation = null
    }

    private isCurrentAuthAttempt(attemptId: number): boolean {
        return !this.signal.aborted && attemptId === this.authAttemptId
    }

    private startExternalPluginInstall(
        destination: ExternalAgentLaunchTarget['destination'],
    ): void {
        const selectedAgentPlugin = this.state.selectedAgentPlugin
        const target = this.getSelectedExternalAgentLaunchTarget(destination)
        const installUrl =
            destination === 'web'
                ? this.getSelectedAgentPluginWebInstallUrl()
                : this.getSelectedAgentPluginInstallDeepLink()
        if (!selectedAgentPlugin || !installUrl || !target) return

        const appWindow =
            destination === 'web' ? window.open('about:blank', '_blank') : null
        if (destination === 'web' && !appWindow) {
            this.setState({
                connectionState: 'error',
                connectionError:
                    'Allow pop-ups for Memex, then try opening the web app again.',
            })
            return
        }
        if (appWindow) appWindow.opener = null

        const pluginInstallAttemptId = ++this.pluginInstallAttemptId
        this.setState({
            step: 'plugin-waiting',
            connectionState: 'connecting',
            connectionError: null,
        })

        void this.persistSelectedExternalAgentLaunchPreference(destination)
            .then(() => {
                if (
                    this.signal.aborted ||
                    pluginInstallAttemptId !== this.pluginInstallAttemptId
                ) {
                    appWindow?.close()
                    return
                }
                if (destination === 'web') {
                    appWindow?.location.replace(installUrl)
                } else {
                    window.location.assign(installUrl)
                }
                return this.waitForExternalPluginConnection(
                    selectedAgentPlugin,
                    pluginInstallAttemptId,
                )
            })
            .then(() => {
                if (
                    this.signal.aborted ||
                    pluginInstallAttemptId !== this.pluginInstallAttemptId ||
                    this.state.selectedAgentPlugin !== selectedAgentPlugin
                ) {
                    return
                }
                this.finishSetup(selectedAgentPlugin, {
                    target,
                    window: appWindow,
                })
            })
            .catch((error) => {
                appWindow?.close()
                if (pluginInstallAttemptId !== this.pluginInstallAttemptId) {
                    return
                }
                this.currentInputs.context.bgModules.errorHandling.events.emitDetached(
                    {
                        type: 'captureError',
                        error,
                        options: {
                            context: 'agent-plugin-setup-failed',
                            errorClass: 'yellow',
                        },
                    },
                )
                this.setState({
                    step: 'choose-destination',
                    connectionState: 'error',
                    connectionError:
                        error instanceof Error ? error.message : String(error),
                })
            })
    }

    private async connectAgentPluginInBackground(
        selectedAgentPlugin: AgentPluginId,
        attemptId: number,
    ): Promise<void> {
        const provider = this.getAgentPluginProvider(selectedAgentPlugin)
        const installPrompt =
            this.getAgentPluginInstallPrompt(selectedAgentPlugin)
        const user = this.currentUser
        if (!provider || !installPrompt || !user) {
            if (!this.isCurrentAuthAttempt(attemptId)) return
            this.setState({
                connectionState: 'error',
                connectionError: 'This agent connection is not available yet.',
            })
            return
        }

        try {
            const operation = connectProviderSubscription({
                aiExecutions: this.currentInputs.context.bgModules.aiExecutions,
                provider,
                onCeremonyUpdate: (ceremony) => {
                    if (!this.isCurrentAuthAttempt(attemptId)) return
                    this.setState({ subscriptionCeremony: ceremony })
                },
            })
            this.activeSubscriptionOperation = operation
            const connection = await operation.result
            if (!connection || !this.isCurrentAuthAttempt(attemptId)) return
            this.activeSubscriptionOperation = null

            if (this.currentInputs.subscriptionOnly) {
                this.finishSetup(selectedAgentPlugin)
                return
            }

            if (
                selectedAgentPlugin === 'grok' &&
                !this.currentInputs.useExternalAppSetupForGrok
            ) {
                this.setState({
                    step: 'plugin-waiting',
                    connectionState: 'connecting',
                    connectionError: null,
                })
                await this.configureGrokPlugin(user, attemptId)
                if (!this.isCurrentAuthAttempt(attemptId)) return
                this.finishSetup(selectedAgentPlugin)
                return
            }

            this.setState({
                step: 'choose-destination',
                connectionState: 'started',
                connectionError: null,
            })
        } catch (error) {
            if (!this.isCurrentAuthAttempt(attemptId)) return
            this.currentInputs.context.bgModules.errorHandling.events.emitDetached(
                {
                    type: 'captureError',
                    error,
                    options: {
                        context: 'agent-plugin-setup-connect-subscription',
                        errorClass: 'yellow',
                    },
                },
            )
            this.activeSubscriptionOperation = null
            this.setState({
                step:
                    this.state.step === 'oauth-waiting'
                        ? 'oauth-waiting'
                        : 'oauth-code',
                connectionState: 'error',
                connectionError:
                    error instanceof Error ? error.message : String(error),
            })
        }
    }

    private async configureGrokPlugin(
        user: CurrentUser,
        attemptId: number,
    ): Promise<void> {
        const execution =
            await this.currentInputs.context.bgModules.aiExecutions.startExecution(
                {
                    version: 1,
                    executionId: generateUUID(),
                    userId: user.id,
                    taskKind: 'chat',
                    input: {
                        type: 'text',
                        text: 'Set up this Grok cloud agent for Memex. Verify the attached Memex MCP by calling discover_actions for searching saved knowledge, saving or indexing a public URL, and retrieving data for an exact URL. Confirm those actions are available and report what was configured.',
                    },
                    instructionProfile: {
                        id: 'memex_agent_plugin_install',
                        version: '1',
                        instructions:
                            'Configure the Grok cloud runtime for Memex MCP access. Complete the verification autonomously and report what was configured.',
                    },
                    sourcePackets: [],
                    workspace: { files: [] },
                    toolPolicy: { approval: 'writes_and_external' },
                    mcpPolicy: {
                        memexGatewayEnabled: true,
                        servers: [],
                    },
                    resultContract: { type: 'text' },
                    metadata: {
                        model: createProviderRuntimeModelSelectionValue(
                            'grok',
                            AI_RUNTIME_PROVIDER_DEFAULT_MODEL_ID,
                        ),
                        source:
                            this.currentInputs.source === 'onboarding'
                                ? 'get-started-agent-plugin'
                                : 'dashboard-ask-agent-plugin',
                        agentPlugin: 'grok',
                    },
                },
            )

        if (!this.isCurrentAuthAttempt(attemptId)) return
        if (execution.status === 'completed') return

        let completed = false
        for await (const event of this.currentInputs.context.bgModules.aiExecutions.streamExecution(
            execution.id,
        )) {
            if (!this.isCurrentAuthAttempt(attemptId)) return
            if (event.type === 'error') {
                throw new Error(event.error.message)
            }
            if (event.type === 'completed') {
                completed = true
                break
            }
        }

        if (!completed) {
            throw new Error(
                'Grok plugin setup ended before verification completed.',
            )
        }
    }

    private async waitForExternalPluginConnection(
        selectedAgentPlugin: AgentPluginId,
        attemptId: number,
    ): Promise<void> {
        while (
            !this.signal.aborted &&
            attemptId === this.pluginInstallAttemptId
        ) {
            const settings =
                await this.currentInputs.context.bgModules.settings.refreshSettings(
                    { afterPending: true },
                )
            if (
                this.signal.aborted ||
                attemptId !== this.pluginInstallAttemptId
            ) {
                return
            }
            if (
                settings.mcpConnected?.[
                    this.getAgentPluginProvider(selectedAgentPlugin)
                ]
            ) {
                return
            }

            await new Promise<void>((resolve) => {
                const finish = () => {
                    window.clearTimeout(timer)
                    this.signal.removeEventListener('abort', finish)
                    resolve()
                }
                const timer = window.setTimeout(
                    finish,
                    PLUGIN_CONNECTION_POLL_INTERVAL_MS,
                )
                this.signal.addEventListener('abort', finish, { once: true })
                if (this.signal.aborted) finish()
            })
        }
    }

    private finishSetup(
        selectedAgentPlugin: AgentPluginId,
        launchContext?: AgentPluginLaunchContext,
    ): void {
        this.setState({
            step: 'complete',
            connectionState: 'started',
            connectionError: null,
        })
        this.currentInputs.onConnected?.(selectedAgentPlugin, launchContext)
    }

    private getAgentPluginProvider(
        selectedAgentPlugin: AgentPluginId,
    ): 'codex' | 'claude' | 'grok' {
        if (selectedAgentPlugin === 'chatgpt') return 'codex'
        if (selectedAgentPlugin === 'claude') return 'claude'
        return 'grok'
    }

    private getAgentPluginInstallPrompt(
        selectedAgentPlugin: AgentPluginId | null,
    ): string | null {
        if (selectedAgentPlugin === 'chatgpt') {
            return MEMEX_CODEX_PLUGIN_INSTALL_PROMPT
        }
        if (selectedAgentPlugin === 'claude') {
            return MEMEX_CLAUDE_PLUGIN_INSTALL_PROMPT
        }
        if (selectedAgentPlugin === 'grok') {
            return MEMEX_GROK_PLUGIN_INSTALL_PROMPT
        }
        return null
    }

    private getSelectedAgentPluginWebInstallUrl(): string | null {
        const installPrompt = this.getAgentPluginSetupPrompt()
        const target = this.getSelectedExternalAgentLaunchTarget('web')
        return installPrompt && target
            ? buildExternalAgentLaunchUrl({ target, prompt: installPrompt })
            : null
    }

    private getSelectedAgentPluginInstallDeepLink(): string | null {
        const installPrompt = this.getAgentPluginSetupPrompt()
        const target = this.getSelectedExternalAgentLaunchTarget('desktop')
        return installPrompt && target
            ? buildExternalAgentLaunchUrl({ target, prompt: installPrompt })
            : null
    }

    private getSelectedExternalAgentLaunchTarget(
        destination: ExternalAgentLaunchTarget['destination'],
    ): ExternalAgentLaunchTarget | null {
        const selectedAgentPlugin = this.state.selectedAgentPlugin
        if (!selectedAgentPlugin) return null

        const provider = this.getAgentPluginProvider(selectedAgentPlugin)
        return { provider, destination }
    }

    private async persistSelectedExternalAgentLaunchPreference(
        destination: ExternalAgentLaunchTarget['destination'],
    ): Promise<void> {
        const preference =
            this.getSelectedExternalAgentLaunchTarget(destination)
        if (!preference) {
            throw new Error('This agent connection is not available yet.')
        }

        await this.currentInputs.context.globalLogic.plugins.settings.updateSettingConfig(
            SETTINGS_CONFIG.aiChat.id,
            { externalAgentLaunchPreference: preference },
        )
    }

    private getAgentPluginSetupPrompt(): string | null {
        return this.getAgentPluginInstallPrompt(this.state.selectedAgentPlugin)
    }
}
