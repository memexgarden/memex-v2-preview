import { MEMEX_PUBLIC_ENDPOINT_PATHS } from '@app/common/features/self-hosting/endpoints'

export const SETUP_SIGN_IN_CHECK_PARAM = 'verifySignIn'

export const SIGN_UP_PROVIDERS = {
    google: {
        label: 'Google',
        clientId: 'googleClientId',
        secret: 'googleClientSecret',
        settingsUrl: 'https://console.cloud.google.com/auth/clients',
        docsUrl:
            'https://developers.google.com/identity/protocols/oauth2/web-server',
        instructions:
            'Create a Web application client and add the callback under Authorized redirect URIs.',
    },
    twitter: {
        label: 'X (Twitter)',
        clientId: 'twitterClientId',
        secret: 'twitterClientSecret',
        settingsUrl: 'https://developer.x.com/en/portal/dashboard',
        docsUrl:
            'https://docs.x.com/fundamentals/authentication/oauth-2-0/authorization-code',
        instructions:
            'Open your app’s User authentication settings, enable OAuth 2.0 for a Web App, and enter the callback as a Redirect URI.',
    },
    github: {
        label: 'GitHub',
        clientId: 'githubClientId',
        secret: 'githubClientSecret',
        settingsUrl: 'https://github.com/settings/developers',
        docsUrl:
            'https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/creating-an-oauth-app',
        instructions:
            'Open OAuth Apps, create or select your app, and add the callback under Authorization callback URL.',
    },
} as const

export const SIGN_UP_PROVIDER_ICONS = {
    google: 'googleLogo',
    twitter: 'xLogo',
    github: 'githubLogo',
} as const

export type SignUpProvider = keyof typeof SIGN_UP_PROVIDERS
export const SIGN_UP_PROVIDER_IDS = Object.keys(
    SIGN_UP_PROVIDERS,
) as SignUpProvider[]

export function isSignUpProvider(
    value: string | null,
): value is SignUpProvider {
    return value !== null && Object.hasOwn(SIGN_UP_PROVIDERS, value)
}

export function getProviderCallbackUrl(publicOrigin: string): string {
    return new URL(
        `${MEMEX_PUBLIC_ENDPOINT_PATHS.authApi}/callback`,
        publicOrigin,
    ).href
}
