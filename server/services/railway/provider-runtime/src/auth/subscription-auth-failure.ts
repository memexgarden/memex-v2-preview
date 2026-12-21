/** Authentication failures, distinct from quota, transport, and provider errors. */
export function subscriptionAuthenticationFailure(
    error: unknown,
    providerOutput = '',
): string | undefined {
    const message = error instanceof Error ? error.message : String(error)
    const normalized = `${message}\n${providerOutput}`.toLowerCase()
    const terminal = [
        /\brefresh_token_(?:expired|revoked|invalid|invalidated|reused)\b/,
        /\binvalid_grant\b/,
        /refresh token[^\n]*(?:expired|revoked|invalidated|already (?:been )?used|reused|no longer valid)/,
        /oauth (?:session|token)[^\n]*(?:expired|revoked|invalid|invalidated|could not be refreshed|failed to refresh|no longer valid)/,
        /(?:failed|unable) to refresh[^\n]*(?:oauth|auth|access|refresh)[^\n]*(?:token|session|credentials)/,
        /failed to authenticate[^\n]*(?:expired|revoked|invalid|could not be refreshed|failed to refresh|re-?authenticate|login)/,
    ].find((pattern) => pattern.test(normalized))
    const reason = terminal?.exec(normalized)?.[0]
    if (reason)
        return `The provider connection requires authentication: ${reason}.`
    if (
        /\b(?:401|unauthorized|token_expired|invalid_token|authentication_error)\b/.test(
            normalized,
        ) ||
        /(?:access token|oauth (?:token|session)|subscription credentials)[^\n]*(?:expired|invalid|revoked)/.test(
            normalized,
        )
    ) {
        return 'The provider rejected the current authentication credentials.'
    }
    if (
        /\b(?:not logged in|login required|authentication required|connection requires authentication|invalid api key|missing (?:api key|authentication credentials))\b/.test(
            message.toLowerCase(),
        )
    )
        return message
    return undefined
}
