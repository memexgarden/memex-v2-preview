export function buildFeatureEnvironment(config: {
    socialProviderMode: 'disabled' | 'memex' | 'socialcrawl'
    socialProviderKey?: string
    memexSocialProviderRapidApiHost?: string
    openRouterApiKey?: string
    googleClientId?: string
    googleClientSecret?: string
    githubClientId?: string
    githubClientSecret?: string
    appleClientId?: string
    appleClientSecret?: string
    twitterClientId?: string
    twitterClientSecret?: string
    facebookClientId?: string
    facebookClientSecret?: string
}): Record<string, string>
