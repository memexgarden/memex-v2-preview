import { Logic } from '@app/common/features/core/logic/logic'
import type { TaskState } from '@app/common/features/core/logic/logic'
import {
    aiRuntimeProviderSupportsSubscription,
    type AiRuntimeProvider,
} from '@app/common/features/ai-runtime'
import type { OpenRouterApiKeyStatus } from '@app/common/features/ai-chat/types'
import type { AiRuntimeSubscriptionCeremony } from '@/features/ai-runtime/services/types'
import { copyTextToClipboard } from '@/utils/clipboard'
import type { AIChatDependencies } from '../ai-chat-logic'

type ConnectionMethod = 'api_key' | 'subscription'
export type ConnectionProvider = AiRuntimeProvider | 'openrouter'

const PROVIDER_LABELS: Record<ConnectionProvider, string> = {
    codex: 'ChatGPT',
    claude: 'Claude',
    grok: 'Grok',
    muse: 'Muse Code',
    kimi: 'Kimi',
    qwen: 'Qwen',
    openrouter: 'OpenRouter',
}

function isReachabilityError(message: string): boolean {
    return /could not reach memex|failed to fetch|network request failed|network connection|internet connection/i.test(
        message,
    )
}

function isRejectedApiKeyError(error: unknown, message: string): boolean {
    const errorCode =
        error && typeof error === 'object' && 'errorCode' in error
            ? (error as { errorCode?: unknown }).errorCode
            : undefined
    return (
        errorCode === 'provider_key_invalid' ||
        /rejected the (?:supplied|provided) (?:api )?key/i.test(message)
    )
}

function formatProviderConnectionError(
    provider: ConnectionProvider,
    error: unknown,
    fallback: string,
): { message: string; shouldCapture: boolean } {
    const label = PROVIDER_LABELS[provider]
    const rawMessage = error instanceof Error ? error.message : String(error)

    if (isRejectedApiKeyError(error, rawMessage)) {
        return {
            message: `${label} rejected this API key. Check the key and try again.`,
            shouldCapture: false,
        }
    }

    if (isReachabilityError(rawMessage)) {
        return {
            message:
                'Could not reach Memex. Check your internet connection and try again.',
            shouldCapture: false,
        }
    }

    return {
        message: fallback,
        shouldCapture: true,
    }
}

export interface ProviderConnectionGateLogicDependencies extends Pick<
    AIChatDependencies,
    'bgModules' | 'services'
> {
    defaultProvider?: AiRuntimeProvider
    onConnected: (
        openRouterKeyStatus?: OpenRouterApiKeyStatus | null,
    ) => Promise<void>
}

export interface ProviderConnectionGateLogicState {
    selectedProvider: AiRuntimeProvider
    providerMenuTarget: HTMLElement | null
    expandedProvider: ConnectionProvider | null
    connectionMethod: ConnectionMethod | null
    apiKeyDrafts: Record<ConnectionProvider, string>
    ceremonies: Partial<
        Record<AiRuntimeProvider, AiRuntimeSubscriptionCeremony>
    >
    connectionState: TaskState
    cancelSubscriptionState: TaskState
    cancelSubscriptionError: string | null
    isSubscriptionSignInOpen: boolean
    authorizationCode: string
    codeSubmissionState: 'idle' | 'submitting' | 'submitted'
    error: string | null
}

export type ProviderConnectionGateLogicIdentityDependencies = Pick<
    ProviderConnectionGateLogicDependencies,
    'services' | 'bgModules'
>
export type ProviderConnectionGateLogicProps = Omit<
    ProviderConnectionGateLogicDependencies,
    keyof ProviderConnectionGateLogicIdentityDependencies
>

export class ProviderConnectionGateLogic extends Logic<
    ProviderConnectionGateLogicIdentityDependencies & {
        initialInputs: ProviderConnectionGateLogicProps
    },
    ProviderConnectionGateLogicState
> {
    private connectionAttemptId = 0
    private activeCeremonyId: string | null = null
    private readonly pendingSubscriptionCancellations = new Set<string>()

    constructor(
        deps: ProviderConnectionGateLogicIdentityDependencies & {
            initialInputs: ProviderConnectionGateLogicProps
        },
    ) {
        const props = deps.initialInputs
        const selectedProvider =
            props.defaultProvider &&
            aiRuntimeProviderSupportsSubscription(props.defaultProvider)
                ? props.defaultProvider
                : 'codex'
        super({
            deps,
            initialState: {
                selectedProvider,
                providerMenuTarget: null,
                expandedProvider: null,
                connectionMethod: null,
                apiKeyDrafts: {
                    codex: '',
                    claude: '',
                    grok: '',
                    muse: '',
                    kimi: '',
                    qwen: '',
                    openrouter: '',
                },
                ceremonies: {},
                connectionState: 'pristine',
                cancelSubscriptionState: 'pristine',
                cancelSubscriptionError: null,
                isSubscriptionSignInOpen: false,
                authorizationCode: '',
                codeSubmissionState: 'idle',
                error: null,
            },
        })
    }

    protected async onInitialize(): Promise<void> {
        if (
            this.state.connectionMethod === 'api_key' &&
            this.state.connectionState === 'running'
        ) {
            this.setState({ connectionState: 'pristine' })
        }
    }

    protected async onCleanup(): Promise<void> {
        this.connectionAttemptId += 1
        await this.cancelActiveSubscription()
    }

    private async cancelActiveSubscription(): Promise<void> {
        if (this.activeCeremonyId) {
            this.pendingSubscriptionCancellations.add(this.activeCeremonyId)
            this.activeCeremonyId = null
        }
        const attempted = new Set<string>()
        while (
            this.state.cancelSubscriptionState !== 'running' &&
            [...this.pendingSubscriptionCancellations].some(
                (id) => !attempted.has(id),
            )
        ) {
            await this.executeTask('cancelSubscription', async () => {
                for (const id of this.pendingSubscriptionCancellations) {
                    if (attempted.has(id)) continue
                    attempted.add(id)
                    try {
                        await this.deps.bgModules.aiExecutions.cancelSubscription(
                            id,
                        )
                        this.pendingSubscriptionCancellations.delete(id)
                    } catch (error) {
                        this.deps.bgModules.errorHandling.events.emitDetached({
                            type: 'captureError',
                            error,
                            options: {
                                context:
                                    'provider-connection-gate:cancel-subscription',
                                errorClass: 'yellow',
                            },
                        })
                    }
                }
                if (this.pendingSubscriptionCancellations.size > 0) {
                    throw new Error(
                        'Could not cancel the previous subscription sign-in.',
                    )
                }
            })
            if (this.signal.aborted) return
        }
    }

    resetConnection = (): void => {
        this.connectionAttemptId += 1
        this.setState({
            expandedProvider: null,
            connectionMethod: null,
            connectionState: 'pristine',
            isSubscriptionSignInOpen: false,
            authorizationCode: '',
            codeSubmissionState: 'idle',
            error: null,
        })
        void this.cancelActiveSubscription()
    }

    openProviderMenu = (target: HTMLElement): void => {
        this.setState({ providerMenuTarget: target })
    }

    closeProviderMenu = (): void => {
        this.setState({ providerMenuTarget: null })
    }

    /** Picking a provider in the menu starts its subscription link right away. */
    selectSubscriptionProvider = (provider: AiRuntimeProvider): void => {
        this.setState({ providerMenuTarget: null })
        this.chooseSubscription(provider)
    }

    chooseApiKey = (provider: ConnectionProvider): void => {
        this.resetConnection()
        this.setState({
            expandedProvider: provider,
            connectionMethod: 'api_key',
            error: null,
        })
    }

    chooseSubscription = (provider: AiRuntimeProvider): void => {
        this.resetConnection()
        this.setState({
            selectedProvider: provider,
            expandedProvider: provider,
            connectionMethod: 'subscription',
            ceremonies: { ...this.state.ceremonies, [provider]: undefined },
            error: null,
        })
        void this.connectSubscription(provider)
    }

    setApiKeyDraft = (provider: ConnectionProvider, value: string): void => {
        this.setState({
            apiKeyDrafts: {
                ...this.state.apiKeyDrafts,
                [provider]: value,
            },
            error: null,
        })
    }

    handleApiKeyKeyDown(
        event: {
            stopPropagation: () => void
            defaultPrevented: boolean
            nativeEvent: { isComposing: boolean }
            key: string
        },
        provider: ConnectionProvider,
    ): void {
        event.stopPropagation()
        if (event.defaultPrevented || event.nativeEvent.isComposing) return
        if (event.key === 'Enter') void this.connectApiKey(provider)
    }

    connectApiKey = async (provider: ConnectionProvider): Promise<void> => {
        const apiKey = this.state.apiKeyDrafts[provider].trim()
        if (!apiKey) {
            this.setState({ error: 'Enter an API key first.' })
            return
        }

        const attemptId = ++this.connectionAttemptId
        this.setState({
            expandedProvider: provider,
            connectionMethod: 'api_key',
            connectionState: 'running',
            error: null,
        })
        const signal = this.signal
        try {
            let openRouterKeyStatus: OpenRouterApiKeyStatus | null | undefined
            if (provider === 'openrouter') {
                openRouterKeyStatus = (
                    await this.deps.bgModules.settings.saveOpenRouterApiKey(
                        apiKey,
                    )
                ).aiChat.config.openRouterApiKeyStatus
            } else {
                await this.deps.bgModules.aiExecutions.createApiKeyConnection({
                    provider,
                    apiKey,
                })
            }
            if (signal.aborted || attemptId !== this.connectionAttemptId) return
            if (this.state.apiKeyDrafts[provider].trim() === apiKey) {
                this.setApiKeyDraft(provider, '')
            }
            await this.currentInputs.onConnected(openRouterKeyStatus)
            if (signal.aborted || attemptId !== this.connectionAttemptId) return
            this.setState({ connectionState: 'success' })
        } catch (error) {
            const formatted = formatProviderConnectionError(
                provider,
                error,
                `Could not connect ${PROVIDER_LABELS[provider]} right now. Please try again.`,
            )
            if (formatted.shouldCapture) {
                this.deps.bgModules.errorHandling.events.emitDetached({
                    type: 'captureError',
                    error,
                    options: {
                        context: 'provider-connection-gate:connect-api-key',
                        errorClass: 'yellow',
                    },
                })
            }
            if (signal.aborted || attemptId !== this.connectionAttemptId) return
            this.setState({
                connectionState: 'error',
                error: formatted.message,
            })
        }
    }

    openSubscriptionSignIn = async (
        provider: AiRuntimeProvider,
    ): Promise<void> => {
        const ceremony = this.state.ceremonies[provider]
        if (!ceremony?.verificationUrl) return

        const attemptId = this.connectionAttemptId
        this.setState({ error: null })
        const copyPromise =
            ceremony.provider !== 'claude' && ceremony.userCode
                ? copyTextToClipboard(
                      this.deps.services.clipboard,
                      ceremony.userCode,
                      { allowPermissionPrompt: true },
                  )
                : Promise.resolve()
        const loginWindow = window.open('about:blank', '_blank')
        if (!loginWindow) {
            await copyPromise.catch(() => undefined)
            if (attemptId !== this.connectionAttemptId) return
            this.setState({
                error: 'Allow pop-ups for Memex, then press Continue again.',
            })
            return
        }
        loginWindow.opener = null
        try {
            await copyPromise
            if (attemptId !== this.connectionAttemptId) {
                loginWindow.close()
                return
            }
            loginWindow.location.replace(ceremony.verificationUrl)
            this.setState({ isSubscriptionSignInOpen: true })
        } catch {
            loginWindow.close()
            if (attemptId !== this.connectionAttemptId) return
            this.setState({
                error: 'The code could not be copied automatically. Copy the code above, then try again.',
            })
        }
    }

    setAuthorizationCode = (authorizationCode: string): void => {
        this.setState({ authorizationCode })
    }

    submitAuthorizationCode = async (): Promise<void> => {
        const ceremony = this.state.ceremonies[this.state.selectedProvider]
        const code = this.state.authorizationCode.trim()
        if (
            ceremony?.provider !== 'claude' ||
            ceremony.status !== 'waiting_for_user' ||
            !code ||
            this.state.codeSubmissionState !== 'idle'
        ) {
            return
        }
        const attemptId = this.connectionAttemptId
        this.setState({ codeSubmissionState: 'submitting', error: null })
        try {
            await this.deps.bgModules.aiExecutions.submitSubscriptionCode(
                ceremony.id,
                code,
            )
            if (attemptId !== this.connectionAttemptId) return
            this.setState({
                authorizationCode: '',
                codeSubmissionState: 'submitted',
            })
        } catch (error) {
            const formatted = formatProviderConnectionError(
                this.state.selectedProvider,
                error,
                'Could not verify the authorization code right now. Check the code and try again.',
            )
            if (formatted.shouldCapture) {
                this.deps.bgModules.errorHandling.events.emitDetached({
                    type: 'captureError',
                    error,
                    options: {
                        context:
                            'provider-connection-gate:submit-authorization-code',
                        errorClass: 'yellow',
                    },
                })
            }
            if (attemptId !== this.connectionAttemptId) return
            this.setState({
                codeSubmissionState: 'idle',
                error: formatted.message,
            })
        }
    }

    private async connectSubscription(
        provider: AiRuntimeProvider,
    ): Promise<void> {
        const attemptId = this.connectionAttemptId
        this.setState({ connectionState: 'running', error: null })
        try {
            const ceremony =
                await this.deps.bgModules.aiExecutions.startSubscription({
                    provider,
                })
            if (this.signal.aborted || attemptId !== this.connectionAttemptId) {
                await this.deps.bgModules.aiExecutions.cancelSubscription(
                    ceremony.id,
                )
                return
            }
            this.activeCeremonyId = ceremony.id
            this.setState({
                ceremonies: { ...this.state.ceremonies, [provider]: ceremony },
            })

            let latestCeremony = ceremony
            for await (const update of this.deps.bgModules.aiExecutions.streamSubscription(
                ceremony.id,
                { timeoutMs: 0 },
            )) {
                if (
                    this.signal.aborted ||
                    attemptId !== this.connectionAttemptId
                )
                    return
                latestCeremony = update
                this.setState({
                    ceremonies: {
                        ...this.state.ceremonies,
                        [provider]: update,
                    },
                })
            }

            if (this.signal.aborted || attemptId !== this.connectionAttemptId)
                return
            if (latestCeremony.status !== 'completed') {
                throw new Error(
                    latestCeremony.error ??
                        `${provider} subscription login ended before it completed`,
                )
            }

            await this.currentInputs.onConnected()
            if (this.signal.aborted || attemptId !== this.connectionAttemptId)
                return
            this.setState({ connectionState: 'success' })
        } catch (error) {
            const formatted = formatProviderConnectionError(
                provider,
                error,
                `Could not connect ${PROVIDER_LABELS[provider]} right now. Please try again.`,
            )
            if (formatted.shouldCapture) {
                this.deps.bgModules.errorHandling.events.emitDetached({
                    type: 'captureError',
                    error,
                    options: {
                        context:
                            'provider-connection-gate:connect-subscription',
                        errorClass: 'yellow',
                    },
                })
            }
            if (this.signal.aborted || attemptId !== this.connectionAttemptId)
                return
            this.setState({
                connectionState: 'error',
                error: formatted.message,
            })
        } finally {
            if (attemptId === this.connectionAttemptId) {
                this.activeCeremonyId = null
            }
        }
    }
}
