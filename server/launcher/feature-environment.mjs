// The instance settings an admin chooses during setup: sign-up providers,
// the social content provider and the OpenRouter key.
export function buildFeatureEnvironment(config) {
    return {
        GOOGLE_CLIENT_ID: config.googleClientId || '',
        GOOGLE_CLIENT_SECRET: config.googleClientSecret || '',
        GOOGLE_SECRET: config.googleClientSecret || '',
        GITHUB_CLIENT_ID: config.githubClientId || '',
        GITHUB_CLIENT_SECRET: config.githubClientSecret || '',
        GITHUB_SECRET: config.githubClientSecret || '',
        APPLE_CLIENT_ID: config.appleClientId || '',
        APPLE_CLIENT_SECRET: config.appleClientSecret || '',
        TWITTER_CLIENT_ID: config.twitterClientId || '',
        TWITTER_CLIENT_SECRET: config.twitterClientSecret || '',
        FACEBOOK_CLIENT_ID: config.facebookClientId || '',
        FACEBOOK_CLIENT_SECRET: config.facebookClientSecret || '',
        MEMEX_OAUTH_PROVIDERS: [
            'chatgpt',
            'claude',
            'grok',
            config.googleClientId ? 'google' : '',
            config.githubClientId ? 'github' : '',
            config.appleClientId ? 'apple' : '',
            config.twitterClientId ? 'twitter' : '',
            config.facebookClientId ? 'facebook' : '',
        ]
            .filter(Boolean)
            .join(','),
        MEMEX_SOCIAL_PROVIDER_MODE: config.socialProviderMode,
        SOCIALCRAWL_API_KEY:
            config.socialProviderMode === 'socialcrawl'
                ? config.socialProviderKey
                : '',
        MEMEX_SOCIAL_RAPIDAPI_HOST:
            config.socialProviderMode === 'memex'
                ? config.memexSocialProviderRapidApiHost || ''
                : '',
        OPENROUTER_API_KEY: config.openRouterApiKey || '',
        MEMEX_AI_CHAT_ENABLED: config.openRouterApiKey ? 'true' : 'false',
    }
}
