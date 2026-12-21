import { Logic } from '@app/common/features/core/logic/logic'
import { MEMEX_PUBLIC_ENDPOINT_PATHS } from '@app/common/features/self-hosting/endpoints'
import { getPublishableKey } from '@/setup/api-url'
import { useLogic } from '@/features/core/logic/use-logic'
import { Alert, AlertDescription } from '@/features/core/ui/coss/alert'
import { Spinner } from '@/features/core/ui/coss/spinner'
import { ConsoleLoggerService } from '@app/common/features/core/services/console-logger-service'
import { BackgroundSentryErrorHandler } from '@/features/error-handling/services/sentry'
import { StepLayout, renderAnimatedQuestionTitle } from '../step-layout'
import { mountSetupPage } from './mount'
import {
    SIGN_UP_PROVIDERS,
    type SignUpProvider,
} from '@/features/self-hosting/ui/sign-up-providers'

interface ProviderCheck {
    verify(
        provider: SignUpProvider,
        accessToken: string,
        signal: AbortSignal,
    ): Promise<void>
}

const providerCheck: ProviderCheck = {
    async verify(provider, accessToken, signal) {
        const headers = {
            'x-memex-key': getPublishableKey(),
            authorization: `Bearer ${accessToken}`,
        }
        const authApi = MEMEX_PUBLIC_ENDPOINT_PATHS.authApi
        const options = { headers, signal, credentials: 'omit' as const }
        const response = await fetch(`${authApi}/user`, options)
        if (!response.ok)
            throw new Error('The instance could not verify the sign-in result.')
        const user = (await response.json()) as {
            app_metadata?: { provider?: string }
        }
        if (signal.aborted) return
        const logout = await fetch(`${authApi}/logout?scope=local`, {
            ...options,
            method: 'POST',
        })
        if (!logout.ok)
            throw new Error('The verification session could not be closed.')
        const signedInWith = user.app_metadata?.provider
        if (
            signedInWith !== provider &&
            !(provider === 'twitter' && signedInWith === 'x')
        ) {
            throw new Error('The sign-in completed with a different provider.')
        }
    },
}

const errorHandling = new BackgroundSentryErrorHandler({
    logger: new ConsoleLoggerService({ minLevel: 'debug' }),
})
type CheckDependencies = {
    accessToken: string | null
    provider: SignUpProvider
    service: ProviderCheck
}

class VerifySignInLogic extends Logic<
    CheckDependencies,
    { loading: boolean; error: string | null }
> {
    constructor(deps: CheckDependencies) {
        super({
            deps,
            initialState: { loading: true, error: null },
        })
    }

    protected async onInitialize() {
        const { accessToken, provider, service } = this.deps
        if (!accessToken) {
            this.complete(
                'Sign-up did not complete. Check the client credentials and callback URL in your provider settings.',
            )
            return
        }
        try {
            await service.verify(provider, accessToken, this.signal)
            if (!this.signal.aborted) this.complete(null)
        } catch (error) {
            if (this.signal.aborted) return
            errorHandling.captureError(error, {
                context: 'self-hosted-setup-verify-sign-in',
                errorClass: 'yellow',
            })
            this.complete(
                error instanceof Error
                    ? error.message
                    : 'The sign-in check failed.',
            )
        }
    }

    private complete(error: string | null) {
        this.setState({ loading: false, error })
    }
}

function VerifySignInPage({
    provider,
    accessToken,
}: Omit<CheckDependencies, 'service'>) {
    const { state } = useLogic({
        LogicClass: VerifySignInLogic,
        deps: { provider, accessToken, service: providerCheck },
    })
    const label = SIGN_UP_PROVIDERS[provider].label
    const title = state.loading
        ? 'Checking sign-up'
        : state.error
          ? 'Sign-up check failed'
          : `${label} sign-up verified`
    return (
        <StepLayout prompt={renderAnimatedQuestionTitle(title)}>
            {state.loading ? (
                <Spinner aria-label="Checking sign-up" />
            ) : state.error ? (
                <Alert variant="error" role="alert">
                    <AlertDescription>{state.error}</AlertDescription>
                </Alert>
            ) : (
                <p className="m-0 text-sm text-muted-foreground">
                    You can close this tab and continue setup.
                </p>
            )}
        </StepLayout>
    )
}

export function renderVerifySignIn(provider: SignUpProvider) {
    const url = new URL(window.location.href)
    const accessToken = new URLSearchParams(url.hash.slice(1)).get(
        'access_token',
    )
    url.hash = ''
    window.history.replaceState(window.history.state, '', url.href)
    mountSetupPage(
        <VerifySignInPage provider={provider} accessToken={accessToken} />,
    )
}
