const TWITTER_BOT_PLACEHOLDER_EMAIL_DOMAIN = 'twitter-bot.memex.garden'

export function isTwitterBotPlaceholderEmail(
    email: string | null | undefined,
): boolean {
    const normalizedEmail = email?.trim().toLowerCase()
    return Boolean(
        normalizedEmail?.endsWith(`@${TWITTER_BOT_PLACEHOLDER_EMAIL_DOMAIN}`),
    )
}
