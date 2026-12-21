import { Logic } from '@app/common/features/core/logic/logic'
import type { TaskState } from '@app/common/features/core/logic/logic'
import type { OptionsContextType } from '@/options-script/types'
import type {
    OAuthAuthorizationRequest,
    OAuthRelayServiceInterface,
} from '../services/oauth-relay-service'

export interface OAuthConnectorConsentLogicState {
    verifyClientState: TaskState
    verifyClientError: string | null
    verifiedClientName: string | null
    authorizeState: TaskState
    authorizeError: string | null
}

export interface OAuthConnectorConsentLogicDependencies {
    auth: Pick<OptionsContextType['bgModules']['auth'], 'refreshIdToken'>
    errorHandling?: Pick<
        OptionsContextType['bgModules']['errorHandling'],
        'events'
    >
    oauthRelay: OAuthRelayServiceInterface
    endpoint: string
    clientLookupEndpoint: string
    authorizationRequest: OAuthAuthorizationRequest
    accessDeniedRedirectUrl: string
    assignLocation: (url: string) => void
}

export class OAuthConnectorConsentLogic extends Logic<
    Pick<OAuthConnectorConsentLogicDependencies, 'auth' | 'errorHandling'> & {
        initialInputs: Omit<
            OAuthConnectorConsentLogicDependencies,
            'auth' | 'errorHandling'
        >
    },
    OAuthConnectorConsentLogicState
> {
    constructor(
        deps: Pick<
            OAuthConnectorConsentLogicDependencies,
            'auth' | 'errorHandling'
        > & {
            initialInputs: Omit<
                OAuthConnectorConsentLogicDependencies,
                'auth' | 'errorHandling'
            >
        },
    ) {
        super({
            deps,

            initialState: {
                verifyClientState: 'pristine',
                verifyClientError: null,
                verifiedClientName: null,
                authorizeState: 'pristine',
                authorizeError: null,
            },
        })
    }

    protected async onInitialize(): Promise<void> {
        await this.verifyClient()
    }

    protected onInputsChange(
        previous: Omit<
            OAuthConnectorConsentLogicDependencies,
            'auth' | 'errorHandling'
        >,
    ): void {
        if (
            previous.clientLookupEndpoint !==
                this.currentInputs.clientLookupEndpoint ||
            previous.authorizationRequest.client_id !==
                this.currentInputs.authorizationRequest.client_id ||
            previous.authorizationRequest.redirect_uri !==
                this.currentInputs.authorizationRequest.redirect_uri
        ) {
            void this.verifyClient()
        }
    }

    private verifyClient = async (): Promise<void> => {
        await this.executeTask('verifyClient', async () => {
            try {
                const response =
                    await this.currentInputs.oauthRelay.lookupClient({
                        endpoint: this.currentInputs.clientLookupEndpoint,
                        clientId:
                            this.currentInputs.authorizationRequest.client_id,
                        redirectUri:
                            this.currentInputs.authorizationRequest
                                .redirect_uri,
                        signal: this.signal,
                    })
                if (this.signal.aborted) return
                const payload = (await response.json().catch(() => null)) as {
                    client_name?: string
                    error?: string
                } | null
                if (this.signal.aborted) return

                if (!response.ok || !payload?.client_name?.trim()) {
                    throw new Error(
                        'This connector request is invalid or no longer registered.',
                    )
                }

                this.setState({
                    verifiedClientName: payload.client_name.trim(),
                })
            } catch (error) {
                if (this.signal.aborted) return
                this.setState({ verifiedClientName: null })
                throw new Error(
                    error instanceof Error
                        ? error.message
                        : 'Could not verify this connector request.',
                )
            }
        })
    }

    authorize = async (): Promise<void> => {
        if (this.state.verifyClientState !== 'success') {
            return
        }
        const { signal } = this
        const { oauthRelay, endpoint, authorizationRequest, assignLocation } =
            this.currentInputs
        await this.executeTask('authorize', async () => {
            try {
                const session = await this.deps.auth.refreshIdToken()
                const response = await oauthRelay.authorize({
                    endpoint,
                    accessToken: session.accessToken,
                    authorizationRequest,
                })
                const payload = (await response.json().catch(() => null)) as {
                    redirectTo?: string
                    error?: string
                    error_description?: string
                } | null

                if (!response.ok) {
                    throw new Error(
                        payload?.error_description ??
                            payload?.error ??
                            'Authorization failed.',
                    )
                }
                if (!payload?.redirectTo) {
                    throw new Error('Missing redirect target.')
                }

                if (signal.aborted) return
                assignLocation(payload.redirectTo)
            } catch (error) {
                this.deps.errorHandling?.events.emitDetached({
                    type: 'captureError',
                    error,
                    options: {
                        context: 'oauth connector consent',
                        errorClass: 'red',
                    },
                })
                throw new Error(
                    error instanceof Error ? error.message : 'Try again.',
                )
            }
        })
    }

    cancel = (): void => {
        this.currentInputs.assignLocation(
            this.currentInputs.accessDeniedRedirectUrl,
        )
    }
}
