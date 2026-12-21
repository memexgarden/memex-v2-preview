import { Effect } from 'effect'
import type { AuthServiceInterface } from '@app/common/features/auth/services/types'
import { Logic, type TaskState } from '@app/common/features/core/logic/logic'
import { runTask } from '@app/common/features/core/logic/logic-task'
import { MEMEX_SERVICES_AI_COVERAGE } from '@app/common/features/memex-services/contracts'
import type {
    InstanceFeatureSettings,
    InstanceFeatureUpdate,
} from '@app/common/features/self-hosting/feature-settings'
import { ConfirmationDialogLogic } from '@/features/core/ui/components/confirmation-dialog/logic'
import type { ErrorHandlingBackgroundRemoteInterface } from '@/features/error-handling/background/types'
import type {
    AdminUpdateCredentials,
    AdminUpdateServiceInterface,
} from '../services/types'
import type { FeatureSettingsReader } from '../types'
import type { ProviderCredentialsActions } from './provider-credentials-dialog'
import type { AdminActionMessage } from './self-hosting-admin-logic'
import { SIGN_UP_PROVIDERS, type SignUpProvider } from './sign-up-providers'
import { verifyProviderCredentialsEffect } from './verify-provider-credentials'

type Inputs = {
    auth: Pick<AuthServiceInterface, 'refreshIdToken'>
    publicOrigin: string
}
type Section = 'ai' | 'sign-in'

type State = {
    /** From the `selfHostingFeatures` cache, for this instance's origin. */
    settings: InstanceFeatureSettings | null
    loadError: string | null
    error: AdminActionMessage | null
    notice: AdminActionMessage | null
    apiKey: string
    editingKey: boolean
    savingKey: boolean
    connection: SignUpProvider | null
    connectionClientId: string
    connectionKey: string
    connectionError: string | null
    copiedCallback: boolean
    verifying: boolean
    /** The section whose restart button was pressed. */
    restarting: Section | null
    saveKeyState: TaskState
    saveKeyError: string | null
    closeConnectionState: TaskState
    closeConnectionError: string | null
    copyCallbackState: TaskState
    copyCallbackError: string | null
    removeProviderState: TaskState
    removeProviderError: string | null
    restartState: TaskState
    restartError: string | null
}

type Dependencies = {
    adminUpdate: AdminUpdateServiceInterface
    errorHandling: ErrorHandlingBackgroundRemoteInterface
    features: FeatureSettingsReader
    initialInputs: Inputs
}

const CLOSED_CONNECTION = {
    connection: null,
    connectionClientId: '',
    connectionKey: '',
    connectionError: null,
    copiedCallback: false,
}

export class FeatureSettingsLogic
    extends Logic<
        Dependencies,
        State,
        never,
        { confirmation: ConfirmationDialogLogic }
    >
    implements ProviderCredentialsActions
{
    private verification: AbortController | null = null
    private releaseHold: (() => void) | null = null

    constructor(deps: Dependencies) {
        super({
            deps,
            plugins: { confirmation: () => new ConfirmationDialogLogic({}) },
            initialState: {
                ...cachedFeatures(
                    deps.features,
                    deps.initialInputs.publicOrigin,
                ),
                error: null,
                notice: null,
                apiKey: '',
                editingKey: false,
                savingKey: false,
                ...CLOSED_CONNECTION,
                verifying: false,
                restarting: null,
                saveKeyState: 'pristine',
                saveKeyError: null,
                closeConnectionState: 'pristine',
                closeConnectionError: null,
                copyCallbackState: 'pristine',
                copyCallbackError: null,
                removeProviderState: 'pristine',
                removeProviderError: null,
                restartState: 'pristine',
                restartError: null,
            },
        })
    }

    protected override async onInitialize(): Promise<void> {
        this.registerCleanup(() => this.verification?.abort())
        this.registerCleanup(() => {
            this.releaseHold?.()
            this.releaseHold = null
        })
        this.registerCleanup(
            this.deps.features.subscribe(() => this.showCachedFeatures()),
        )
        this.showCachedFeatures()
        void this.holdFeatures()
    }

    protected onInputsChange(previous: Inputs): void {
        if (previous.publicOrigin !== this.currentInputs.publicOrigin) {
            this.showCachedFeatures()
            void this.holdFeatures()
        }
    }

    /** A key that a Logic holds stays fresh; one that it released loads again in the background on the next visit. */
    private holdFeatures(): Promise<void> {
        const { publicOrigin } = this.currentInputs
        this.releaseHold?.()
        this.releaseHold = this.deps.features.holdFeatures(publicOrigin)
        return this.deps.features.ensureFeatures(publicOrigin)
    }

    private showCachedFeatures(): void {
        this.setState(
            cachedFeatures(this.deps.features, this.currentInputs.publicOrigin),
        )
    }

    private report(error: unknown, action: string): string {
        this.deps.errorHandling.events.emitDetached({
            type: 'captureError',
            error,
            options: {
                context: `self-hosting:features-${action}`,
                errorClass: 'yellow',
            },
        })
        return error instanceof Error ? error.message : String(error)
    }

    private credentialsEffect = (): Effect.Effect<
        AdminUpdateCredentials,
        unknown
    > =>
        Effect.gen({ self: this }, function* () {
            const { auth, publicOrigin } = this.currentInputs
            const session = yield* Effect.tryPromise({
                try: () => auth.refreshIdToken(),
                catch: (error) => error,
            })
            return {
                publicOrigin,
                accessToken: session.accessToken,
            }
        })

    /** Loads the settings again; the cache records and reports a failure. */
    load = (): Promise<void> =>
        this.deps.features.refreshFeatures(this.currentInputs.publicOrigin)

    private saveEffect(
        payload: InstanceFeatureUpdate,
    ): Effect.Effect<void, unknown> {
        return Effect.gen({ self: this }, function* () {
            this.setState({ notice: null })
            yield* this.deps.features.saveFeatureEffect(
                this.currentInputs.publicOrigin,
                payload,
            )
        })
    }

    setApiKey = (apiKey: string): void => {
        this.setState({ apiKey, error: null })
    }

    setEditingKey = (editingKey: boolean): void => {
        this.setState({ editingKey, apiKey: '', error: null })
    }

    saveApiKey = (event: { preventDefault(): void }): void => {
        event.preventDefault()
        const apiKey = this.state.apiKey.trim()
        if (apiKey) {
            void this.executeTask('saveKey', () =>
                this.writeApiKeyEffect(apiKey),
            )
        }
    }

    removeApiKey = (): Promise<void> =>
        this.executeTask('saveKey', () =>
            Effect.gen({ self: this }, function* () {
                const signal = this.signal
                const confirmed = yield* Effect.promise(() =>
                    this.plugins.confirmation.request({
                        title: 'Remove the OpenRouter key?',
                        description: this.state.settings?.memexServices
                            .connected
                            ? `AI search uses Memex credits instead. ${MEMEX_SERVICES_AI_COVERAGE}`
                            : 'AI search stops working. Full-text search keeps working.',
                        confirmLabel: 'Remove',
                    }),
                )
                if (signal.aborted || !confirmed) return
                yield* this.writeApiKeyEffect('')
            }),
        )

    private writeApiKeyEffect(apiKey: string): Effect.Effect<void, unknown> {
        return Effect.uninterruptible(
            Effect.gen({ self: this }, function* () {
                if (this.state.savingKey) return
                this.setState({ savingKey: true, error: null })
                yield* this.saveEffect({ setting: 'openRouter', apiKey })
                this.setState({ apiKey: '', editingKey: false })
            }).pipe(
                Effect.tapError((error) =>
                    Effect.sync(() => {
                        this.setState({
                            error: {
                                action: 'ai',
                                message: this.report(error, 'save-openrouter'),
                            },
                        })
                    }),
                ),
                Effect.ensuring(
                    Effect.sync(() => this.setState({ savingKey: false })),
                ),
            ),
        )
    }

    openConnection = (connection: SignUpProvider): void => {
        this.setState({
            ...CLOSED_CONNECTION,
            connection,
            connectionClientId:
                this.state.settings?.signIn.clientIds[connection] ?? '',
            error: null,
        })
    }

    private closeConnection(): void {
        this.verification?.abort()
        this.setState({ ...CLOSED_CONNECTION, verifying: false })
    }

    requestCloseConnection = (): Promise<void> =>
        this.executeTask('closeConnection', () =>
            Effect.gen({ self: this }, function* () {
                const { connection, connectionKey } = this.state
                if (connectionKey) {
                    const signal = this.signal
                    const discard = yield* Effect.promise(() =>
                        this.plugins.confirmation.request({
                            title: 'Discard unverified credentials?',
                            description:
                                'Closing this dialog discards your changes.',
                            confirmLabel: 'Discard and close',
                        }),
                    )
                    if (
                        signal.aborted ||
                        !discard ||
                        this.state.connection !== connection
                    ) {
                        return
                    }
                }
                this.closeConnection()
            }),
        )

    setConnectionClientId = (connectionClientId: string): void => {
        this.setState({ connectionClientId })
    }

    setConnectionKey = (connectionKey: string): void => {
        this.setState({ connectionKey })
    }

    copyCallback = (callbackUrl: string): Promise<void> => {
        const signal = this.signal
        const { connection } = this.state
        return this.executeTask('copyCallback', () =>
            Effect.gen({ self: this }, function* () {
                yield* Effect.tryPromise({
                    try: () => navigator.clipboard.writeText(callbackUrl),
                    catch: (error) => error,
                })
                if (signal.aborted) return
                if (connection === this.state.connection) {
                    this.setState({ copiedCallback: true })
                }
            }).pipe(
                Effect.tapError((error) =>
                    Effect.sync(() => {
                        if (signal.aborted) return
                        const message = this.report(error, 'copy-callback')
                        if (connection === this.state.connection) {
                            this.setState({ connectionError: message })
                        }
                    }),
                ),
            ),
        )
    }

    saveConnection = (event: { preventDefault(): void }): void => {
        event.preventDefault()
        this.verifyCredentials()
    }

    verifyCredentials = (): void => {
        const { connection, verifying } = this.state
        const clientId = this.state.connectionClientId.trim()
        const clientSecret = this.state.connectionKey.trim()
        if (!connection || verifying || !clientId || !clientSecret) return
        const verification = new AbortController()
        this.verification = verification
        void runTask({
            task: () =>
                this.verifyAndSaveEffect(
                    { provider: connection, clientId, clientSecret },
                    verification,
                ),
            signal: verification.signal,
            deps: this.deps,
            name: 'verify',
        })
    }

    /** The instance saves only credentials that completed a sign-in. */
    private verifyAndSaveEffect(
        input: {
            provider: SignUpProvider
            clientId: string
            clientSecret: string
        },
        verification: AbortController,
    ): Effect.Effect<void, unknown> {
        return Effect.gen({ self: this }, function* () {
            this.setState({ verifying: true, connectionError: null })
            yield* verifyProviderCredentialsEffect({
                service: this.deps.adminUpdate,
                getCredentials: this.credentialsEffect,
                input,
                signal: verification.signal,
            })
            if (verification.signal.aborted) return
            // Rule W: once sign-in completed, saving the verified credentials finishes after unmount.
            yield* Effect.uninterruptible(
                this.saveEffect({ setting: 'signInProvider', ...input }),
            )
            if (!verification.signal.aborted) this.closeConnection()
        }).pipe(
            Effect.tapError((error) =>
                Effect.sync(() => {
                    if (verification.signal.aborted) return
                    this.setState({
                        verifying: false,
                        connectionError: this.report(error, 'verify-provider'),
                    })
                }),
            ),
        )
    }

    removeConnection = (): void => {
        const { connection } = this.state
        if (connection) {
            void this.executeTask('removeProvider', () =>
                this.removeProviderEffect(connection),
            )
        }
    }

    private removeProviderEffect(
        provider: SignUpProvider,
    ): Effect.Effect<void, unknown> {
        return Effect.gen({ self: this }, function* () {
            const signal = this.signal
            const { label } = SIGN_UP_PROVIDERS[provider]
            const confirmed = yield* Effect.promise(() =>
                this.plugins.confirmation.request({
                    title: `Remove ${label} sign-in?`,
                    description: `People can no longer sign in with ${label}. Their accounts and data stay.`,
                    confirmLabel: 'Remove',
                }),
            )
            if (signal.aborted || !confirmed) return
            this.setState({ connectionError: null })
            yield* Effect.uninterruptible(
                this.saveEffect({
                    setting: 'signInProvider',
                    provider,
                    clientId: '',
                    clientSecret: '',
                }).pipe(
                    Effect.tapError((error) =>
                        Effect.sync(() => {
                            this.setState({
                                connectionError: this.report(
                                    error,
                                    'remove-provider',
                                ),
                            })
                        }),
                    ),
                ),
            )
            if (this.state.connection === provider) this.closeConnection()
        })
    }

    restart = (section: Section): Promise<void> => {
        const startedAt = this.state.settings?.startedAt
        if (this.state.restarting || startedAt === undefined) {
            return Promise.resolve()
        }
        return this.executeTask('restart', () =>
            Effect.gen({ self: this }, function* () {
                const signal = this.signal
                this.setState({
                    restarting: section,
                    error: null,
                    notice: null,
                })
                const restarted = yield* this.deps.features.restartEffect({
                    publicOrigin: this.currentInputs.publicOrigin,
                    startedAt,
                    signal,
                })
                if (!restarted || signal.aborted) return
                this.setState({
                    restarting: null,
                    notice: {
                        action: section,
                        message:
                            'Memex restarted with your changes. Reload this page to see them everywhere.',
                    },
                })
            }).pipe(
                Effect.tapError((error) =>
                    Effect.sync(() => {
                        const message = this.report(error, 'restart')
                        this.setState({
                            restarting: null,
                            error: { action: section, message },
                        })
                    }),
                ),
            ),
        )
    }
}

function cachedFeatures(
    features: FeatureSettingsReader,
    publicOrigin: string,
): Pick<State, 'settings' | 'loadError'> {
    const { featuresByOrigin, loadErrorByOrigin } = features.state
    return {
        settings: featuresByOrigin[publicOrigin] ?? null,
        loadError: loadErrorByOrigin[publicOrigin] ?? null,
    }
}
