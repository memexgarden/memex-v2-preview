import { Logic } from '@app/common/features/core/logic/logic'
import { HOSTED_MEMEX_PUBLIC_ORIGIN } from '@app/common/features/self-hosting/endpoints'
import type { ExtUIContextType } from '@/ui-scripts/types'
import { ConfirmationDialogLogic } from '@/features/core/ui/components/confirmation-dialog/logic'
import type {
    AdminUpdateCredentials,
    AdminUpdateServiceInterface,
    InstanceSetupFeatures,
} from '@/features/self-hosting/services/types'
import { getMemexWebRuntimeConfig } from '@/setup/api-url'
import {
    SIGN_UP_PROVIDERS,
    SIGN_UP_PROVIDER_IDS,
    type SignUpProvider,
} from '@/features/self-hosting/ui/sign-up-providers'
import type { SetupConnection } from '@/features/self-hosting/ui/provider-credentials-dialog'
import { verifyProviderCredentials } from '@/features/self-hosting/ui/verify-provider-credentials'

const SETUP_STEPS = ['ai-search', 'content-types', 'sign-up-providers'] as const
export type SetupStep = (typeof SETUP_STEPS)[number]

const RESTART_POLL_MS = 1_500
const RESTART_TIMEOUT_MS = 5 * 60 * 1000

/**
 * `checking` while it asks the instance, `setup` for the admin's instance
 * steps, `restarting` while the services apply them, `personal` for the
 * normal get-started flow.
 */
export type SetupPhase = 'checking' | 'setup' | 'restarting' | 'personal'

type State = {
    phase: SetupPhase
    step: SetupStep
    publicOrigin: string
    values: Record<string, string>
    connection: SetupConnection | null
    connectionClientId: string
    connectionKey: string
    copiedCallback: boolean
    verifyingCredentials: boolean
    verifiedCredentials: boolean
    isMobile: boolean
    submitting: boolean
    error: string | null
}

type Inputs = { userId: string | null; hasAuthSession: boolean | null }

type Dependencies = {
    bgModules: Pick<ExtUIContextType['bgModules'], 'auth' | 'errorHandling'>
    adminUpdate: AdminUpdateServiceInterface
    initialInputs: Inputs
}

/** The instance whose setup API is used; null on hosted Memex, which has no instance setup. */
function getInstanceSetupOrigin(): string | null {
    const runtime = getMemexWebRuntimeConfig()
    return runtime && runtime.publicOrigin !== HOSTED_MEMEX_PUBLIC_ORIGIN
        ? runtime.publicOrigin
        : null
}

/**
 * The first steps of /get-started for the admin of a self-hosted instance
 * whose features are not set up yet. Everyone else goes straight to the
 * personal steps.
 */
export class InstanceSetupLogic extends Logic<
    Dependencies,
    State,
    never,
    { confirmation: ConfirmationDialogLogic }
> {
    private readonly service: AdminUpdateServiceInterface | null
    private readonly setupOrigin: string
    private cancelVerification: (() => void) | null = null
    private checkedUserId: string | null | undefined = undefined

    constructor(deps: Dependencies) {
        const setupOrigin = getInstanceSetupOrigin()
        const service = setupOrigin ? deps.adminUpdate : null
        super({
            deps,
            plugins: { confirmation: () => new ConfirmationDialogLogic({}) },
            initialState: {
                // Hosted Memex renders the personal steps at once.
                phase: service ? 'checking' : 'personal',
                step: 'ai-search',
                publicOrigin: '',
                values: {},
                connection: null,
                connectionClientId: '',
                connectionKey: '',
                copiedCallback: false,
                verifyingCredentials: false,
                verifiedCredentials: false,
                isMobile: window.matchMedia('(width < 768px)').matches,
                submitting: false,
                error: null,
            },
        })
        this.service = service
        this.setupOrigin = setupOrigin ?? ''
    }

    protected async onInitialize() {
        const mobile = window.matchMedia('(width < 768px)')
        const syncViewport = () => this.setState({ isMobile: mobile.matches })
        mobile.addEventListener('change', syncViewport)
        this.registerCleanup(() => {
            mobile.removeEventListener('change', syncViewport)
            this.cancelVerification?.()
        })
        await this.check()
    }

    protected onInputsChange(previous: Inputs) {
        if (
            previous.userId !== this.currentInputs.userId ||
            previous.hasAuthSession !== this.currentInputs.hasAuthSession
        )
            void this.check()
    }

    private showError(error: unknown, action: string) {
        this.deps.bgModules.errorHandling.events.emitDetached({
            type: 'captureError',
            error,
            options: {
                context: `self-hosted-setup-${action}`,
                errorClass: 'yellow',
            },
        })
        this.setState({
            error: error instanceof Error ? error.message : String(error),
        })
    }

    private async credentials(): Promise<AdminUpdateCredentials> {
        return {
            publicOrigin: this.setupOrigin,
            accessToken: (await this.deps.bgModules.auth.refreshIdToken())
                .accessToken,
        }
    }

    /** Shows the instance steps only while setup is pending and this user is its admin. */
    private async check() {
        const service = this.service
        const { userId, hasAuthSession } = this.currentInputs
        if (!service || this.state.phase !== 'checking') return
        // Signed out: the personal flow sends the person to sign in first.
        if (hasAuthSession === false) {
            this.setState({ phase: 'personal' })
            return
        }
        // The session is still loading its user.
        if (!userId || this.checkedUserId === userId) return
        this.checkedUserId = userId
        try {
            const setup = await service.setupState({
                publicOrigin: this.setupOrigin,
                signal: this.signal,
            })
            if (this.signal.aborted) return
            if (!setup.instanceSetupPending) {
                this.setState({ phase: 'personal' })
                return
            }
            const status = await service.status({
                ...(await this.credentials()),
                signal: this.signal,
            })
            if (this.signal.aborted || userId !== this.currentInputs.userId)
                return
            if (!status) {
                this.setState({ phase: 'personal' })
                return
            }
            this.setState({
                phase: 'setup',
                publicOrigin: setup.publicOrigin,
                values: {},
            })
        } catch (error) {
            if (this.signal.aborted) return
            this.showError(error, 'load')
            this.checkedUserId = undefined
        }
    }

    /** Loads the setup state again after a failed check. */
    retry = () => {
        this.setState({ error: null })
        void this.check()
    }

    setValue = (name: string, value: string) => {
        this.setState({ values: { ...this.state.values, [name]: value } })
    }

    previous = () => {
        if (this.state.submitting) return
        const step = SETUP_STEPS[SETUP_STEPS.indexOf(this.state.step) - 1]
        if (step) this.setState({ step, error: null })
    }

    openConnection = (connection: SetupConnection) => {
        if (this.state.submitting) return
        this.cancelVerification?.()
        const provider =
            connection === 'social' ? null : SIGN_UP_PROVIDERS[connection]
        const { values } = this.state
        this.setState({
            connection,
            connectionClientId: provider
                ? (values[provider.clientId] ?? '')
                : '',
            connectionKey:
                values[provider?.secret ?? 'socialProviderKey'] ?? '',
            copiedCallback: false,
            verifyingCredentials: false,
            verifiedCredentials:
                !!provider &&
                !!values[provider.clientId] &&
                !!values[provider.secret],
            error: null,
        })
    }

    requestCloseConnection = async () => {
        const { connection, connectionClientId, connectionKey, values } =
            this.state
        if (connection && connection !== 'social') {
            const provider = SIGN_UP_PROVIDERS[connection]
            const hasDraft =
                connectionClientId !== (values[provider.clientId] ?? '') ||
                connectionKey !== (values[provider.secret] ?? '')
            if (hasDraft) {
                const discard = await this.plugins.confirmation.request({
                    title: 'Discard unverified credentials?',
                    description: 'Closing this dialog discards your changes.',
                    confirmLabel: 'Discard and close',
                })
                if (
                    !discard ||
                    this.signal.aborted ||
                    this.state.connection !== connection
                )
                    return
            }
        }
        this.closeConnection()
    }

    private closeConnection = () => {
        this.cancelVerification?.()
        this.setState({
            connection: null,
            connectionClientId: '',
            connectionKey: '',
            error: null,
        })
    }

    verifyCredentials = () => {
        const { connection, verifyingCredentials, verifiedCredentials } =
            this.state
        if (
            !connection ||
            connection === 'social' ||
            verifyingCredentials ||
            verifiedCredentials
        )
            return
        void this.verifyDraftCredentials(connection)
    }

    /** Opens the provider's sign-in with the draft credentials; the instance reports whether it completed. */
    private async verifyDraftCredentials(provider: SignUpProvider) {
        const service = this.service
        const clientId = this.state.connectionClientId.trim()
        const clientSecret = this.state.connectionKey.trim()
        if (!service || !clientId || !clientSecret) return
        const controller = new AbortController()
        const cancel = () => controller.abort()
        this.cancelVerification = cancel
        this.setState({
            verifyingCredentials: true,
            verifiedCredentials: false,
            error: null,
        })
        try {
            await verifyProviderCredentials({
                service,
                getCredentials: () => this.credentials(),
                input: { provider, clientId, clientSecret },
                signal: controller.signal,
            })
            const fields = SIGN_UP_PROVIDERS[provider]
            this.setState({
                values: {
                    ...this.state.values,
                    [fields.clientId]: clientId,
                    [fields.secret]: clientSecret,
                },
                connectionClientId: clientId,
                connectionKey: clientSecret,
                verifiedCredentials: true,
            })
        } catch (error) {
            if (!controller.signal.aborted && !this.signal.aborted) {
                this.showError(error, 'verify-credentials')
            }
        } finally {
            if (this.cancelVerification === cancel) {
                this.cancelVerification = null
                if (!this.signal.aborted) {
                    this.setState({ verifyingCredentials: false })
                }
            }
        }
    }

    setConnectionClientId = (connectionClientId: string) =>
        this.setState({ connectionClientId, verifiedCredentials: false })
    setConnectionKey = (connectionKey: string) =>
        this.setState({ connectionKey, verifiedCredentials: false })

    saveConnection = (event: { preventDefault(): void }) => {
        event.preventDefault()
        if (this.state.connection !== 'social') {
            this.verifyCredentials()
            return
        }
        this.updateConnection('', this.state.connectionKey.trim())
    }

    removeConnection = () => this.updateConnection('', '')

    private updateConnection(clientId: string, key: string) {
        const { connection, values } = this.state
        if (!connection) return
        const provider =
            connection === 'social' ? null : SIGN_UP_PROVIDERS[connection]
        this.setState({
            values: {
                ...values,
                ...(provider ? { [provider.clientId]: clientId } : {}),
                [provider?.secret ?? 'socialProviderKey']: key,
            },
        })
        this.closeConnection()
    }

    copyCallback = async (callbackUrl: string) => {
        const connection = this.state.connection
        try {
            await navigator.clipboard.writeText(callbackUrl)
            if (!this.signal.aborted && connection === this.state.connection) {
                this.setState({ copiedCallback: true })
            }
        } catch (error) {
            if (!this.signal.aborted && connection === this.state.connection) {
                this.showError(error, 'copy-callback')
            }
        }
    }

    submit = (event: { preventDefault(): void }) => {
        event.preventDefault()
        if (this.state.phase !== 'setup' || this.state.submitting) return
        const step = SETUP_STEPS[SETUP_STEPS.indexOf(this.state.step) + 1]
        if (step) {
            this.setState({ step, error: null })
            return
        }
        void this.saveFeatures()
    }

    private featureValues(): InstanceSetupFeatures {
        const { values } = this.state
        const value = (name: string) => values[name]?.trim() || undefined
        const socialProviderKey = value('socialProviderKey')
        return {
            openRouterApiKey: value('openRouterApiKey'),
            socialProviderMode: socialProviderKey ? 'memex' : 'disabled',
            ...(socialProviderKey ? { socialProviderKey } : {}),
            ...Object.fromEntries(
                SIGN_UP_PROVIDER_IDS.flatMap((id) => {
                    const { clientId, secret } = SIGN_UP_PROVIDERS[id]
                    const idValue = value(clientId)
                    const secretValue = value(secret)
                    return idValue && secretValue
                        ? [
                              [clientId, idValue],
                              [secret, secretValue],
                          ]
                        : []
                }),
            ),
        }
    }

    /** Saves the instance features (Rule W: it finishes after unmount), then waits for the restart. */
    private async saveFeatures() {
        const service = this.service
        if (!service) return
        this.setState({ submitting: true, error: null })
        try {
            await service.saveSetupFeatures({
                ...(await this.credentials()),
                features: this.featureValues(),
            })
        } catch (error) {
            if (!this.signal.aborted) {
                this.showError(error, 'save-features')
                this.setState({ submitting: false })
            }
            return
        }
        if (this.signal.aborted) return
        this.setState({ phase: 'restarting', submitting: false })
        await this.waitForInstance(service)
    }

    /**
     * Polls the setup state until the restarted instance reports its setup
     * done. Requests fail while the services restart; only the last failure
     * is shown, once the wait times out.
     */
    private async waitForInstance(service: AdminUpdateServiceInterface) {
        const deadline = Date.now() + RESTART_TIMEOUT_MS
        let lastError: unknown = null
        while (Date.now() < deadline) {
            try {
                const setup = await service.setupState({
                    publicOrigin: this.setupOrigin,
                    signal: this.signal,
                })
                if (this.signal.aborted) return
                if (!setup.instanceSetupPending) {
                    this.setState({ phase: 'personal' })
                    return
                }
            } catch (error) {
                if (this.signal.aborted) return
                lastError = error
            }
            await new Promise<void>((resolve) =>
                window.setTimeout(resolve, RESTART_POLL_MS),
            )
            if (this.signal.aborted) return
        }
        this.showError(
            new Error(
                'Memex did not come back after applying the setup. Reload this page to check again.',
                { cause: lastError },
            ),
            'restart',
        )
    }
}
