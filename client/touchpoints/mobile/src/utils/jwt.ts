export const decodeBase64Url = (value: string): string | null => {
    try {
        const normalized = value.replace(/-/g, '+').replace(/_/g, '/')
        const alphabet =
            'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
        let output = ''
        let buffer = 0
        let bits = 0

        for (const char of normalized) {
            if (char === '=') {
                break
            }

            const value = alphabet.indexOf(char)
            if (value < 0) {
                return null
            }

            buffer = (buffer << 6) | value
            bits += 6

            if (bits >= 8) {
                bits -= 8
                output += String.fromCharCode((buffer >> bits) & 0xff)
            }
        }

        return output
    } catch {
        return null
    }
}

const getJwtStringClaim = (token: string, claim: string): string | null => {
    const [, payload] = token.split('.')
    if (!payload) {
        return null
    }

    const decodedPayload = decodeBase64Url(payload)
    if (!decodedPayload) {
        return null
    }

    try {
        const parsed: unknown = JSON.parse(decodedPayload)
        if (!parsed || typeof parsed !== 'object') {
            return null
        }
        const value: unknown = Reflect.get(parsed, claim)
        return typeof value === 'string' && value.length > 0 ? value : null
    } catch {
        return null
    }
}

export const getJwtIssuer = (token: string): string | null =>
    getJwtStringClaim(token, 'iss')

// This reads session identity; API authorization still verifies the token server-side.
export const getJwtSubject = (token: string): string | null =>
    getJwtStringClaim(token, 'sub')
