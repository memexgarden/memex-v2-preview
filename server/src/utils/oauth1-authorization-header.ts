import crypto from 'node:crypto'

function encodeOAuthValue(value: string): string {
    return encodeURIComponent(value)
        .replaceAll('!', '%21')
        .replaceAll("'", '%27')
        .replaceAll('(', '%28')
        .replaceAll(')', '%29')
        .replaceAll('*', '%2A')
}

// queryParams are part of the signature but must stay out of the header.
export function buildOAuth1AuthorizationHeader(
    method: string,
    requestUrl: string,
    oauthParams: Record<string, string>,
    consumerSecret: string,
    accessTokenSecret: string,
    queryParams: Record<string, string> = {},
): string {
    const sortedEntries = Object.entries({
        ...queryParams,
        ...oauthParams,
    }).sort(([leftKey], [rightKey]) => leftKey.localeCompare(rightKey))
    const parameterString = sortedEntries
        .map(
            ([key, value]) =>
                `${encodeOAuthValue(key)}=${encodeOAuthValue(value)}`,
        )
        .join('&')
    const signatureBaseString = [
        method,
        encodeOAuthValue(requestUrl),
        encodeOAuthValue(parameterString),
    ].join('&')
    const signingKey = `${encodeOAuthValue(consumerSecret)}&${encodeOAuthValue(accessTokenSecret)}`
    const oauthSignature = crypto
        .createHmac('sha1', signingKey)
        .update(signatureBaseString)
        .digest('base64')

    const authorizationEntries = {
        ...oauthParams,
        oauth_signature: oauthSignature,
    }

    return `OAuth ${Object.entries(authorizationEntries)
        .sort(([leftKey], [rightKey]) => leftKey.localeCompare(rightKey))
        .map(
            ([key, value]) =>
                `${encodeOAuthValue(key)}="${encodeOAuthValue(value)}"`,
        )
        .join(', ')}`
}
