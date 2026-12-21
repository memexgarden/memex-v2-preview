import { AsyncLocalStorage } from 'node:async_hooks'
import { createHash } from 'node:crypto'

// Only the request completing this exact provider login receives its tokens.
// Looking up the user's most recent account would be ambiguous for users who
// linked two identities at the same provider.
export const oauthExchange = new AsyncLocalStorage()

const applicationProviders = ['chatgpt', 'claude', 'grok']

function observeProviderResult(providerId) {
    return (tokens) => {
        const result = oauthExchange.getStore()
        if (!result || result.provider !== providerId) return
        if (providerId === 'twitter' || providerId === 'google') {
            result.providerToken = tokens.accessToken
            result.providerRefreshToken = tokens.refreshToken
        }
    }
}

function localProvider({ name, publicOrigin, publicRuntime, privateRuntime, env }) {
    const prefix = 'PROVIDER_RUNTIME_' + name.toUpperCase() + '_LOGIN'
    const clientId = env[prefix + '_CLIENT_ID']?.trim()
    const clientSecret = env[prefix + '_CLIENT_SECRET']?.trim()
    if (!clientId && !clientSecret) return null
    if (!clientId || !clientSecret) throw new Error('Incomplete ' + name + ' sign-in configuration')

    const providerId = 'custom:memex-' + name
    const backchannel = privateRuntime + '/identity/' + name
    return {
        providerId,
        clientId,
        clientSecret,
        authorizationUrl: publicRuntime + '/identity/' + name + '/authorize',
        tokenUrl: backchannel + '/token',
        userInfoUrl: backchannel + '/userinfo',
        redirectURI: publicOrigin + '/api/v1/auth/callback',
        scopes: ['profile'],
        pkce: true,
        // The bridge accepts form credentials. Both ends use URLSearchParams
        // so custom IDs and secrets round-trip through the private token call.
        tokenEndpointAuth: { method: 'client_secret_post' },
        accountSubject: ({ profile }) => profile.sub,
        mapProfileToUser(profile) {
            if (typeof profile.sub !== 'string' || !profile.sub) throw new Error('Missing provider account ID')
            const emailVerified = profile.emailVerified === true &&
                typeof profile.email === 'string' && profile.email.length > 0
            const alias = createHash('sha256').update(providerId + '\0' + profile.sub).digest('hex')
            return {
                name: typeof profile.name === 'string' ? profile.name : name,
                email: emailVerified ? profile.email : alias + '@provider.memex.invalid',
                emailVerified,
            }
        },
    }
}

export function oauthProviderConfiguration({ publicOrigin, env = process.env }) {
    const publicRuntime = publicOrigin + '/api/provider'
    const privateRuntime = (env.PROVIDER_RUNTIME_URL || publicRuntime).replace(/\/+$/, '')
    const genericProviders = applicationProviders
        .map((name) => localProvider({ name, publicOrigin, publicRuntime, privateRuntime, env }))
        .filter(Boolean)
    const socialProviders = {}
    for (const [id, prefix] of [['google', 'GOOGLE'], ['github', 'GITHUB'], ['twitter', 'TWITTER'], ['facebook', 'FACEBOOK'], ['apple', 'APPLE']]) {
        const clientId = env[prefix + '_CLIENT_ID']?.trim() || env['AUTH_EXTERNAL_' + prefix + '_CLIENT_ID']?.trim()
        const clientSecret = env[prefix + '_CLIENT_SECRET']?.trim() || env[prefix + '_SECRET']?.trim() || env['AUTH_EXTERNAL_' + prefix + '_SECRET']?.trim()
        if (!clientId && !clientSecret) continue
        if (!clientId || !clientSecret) throw new Error('Incomplete ' + id + ' sign-in configuration')
        socialProviders[id] = {
            clientId,
            clientSecret,
            redirectURI: publicOrigin + '/api/v1/auth/callback',
            getAccountFields: observeProviderResult(id),
        }
    }
    return { genericProviders, socialProviders }
}
