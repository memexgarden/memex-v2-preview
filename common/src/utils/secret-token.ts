import type { CryptoServiceInterface } from '../services/crypto'

const TOKEN_ALPHABET =
    'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'
const TOKEN_LENGTH = 20

function bytesToHex(bytes: Uint8Array): string {
    return Array.from(bytes)
        .map((byte) => byte.toString(16).padStart(2, '0'))
        .join('')
}

export function generateSecretToken(
    cryptoService: CryptoServiceInterface,
    length: number = TOKEN_LENGTH,
): string {
    if (!Number.isInteger(length) || length <= 0) {
        throw new Error('length must be a positive integer')
    }

    const bytes = cryptoService.randomBytes(length)

    return Array.from(bytes)
        .map((byte) => TOKEN_ALPHABET[byte % TOKEN_ALPHABET.length])
        .join('')
}

export async function hashSecretToken(
    cryptoService: CryptoServiceInterface,
    token: string,
): Promise<string> {
    const payload = new TextEncoder().encode(token)
    const digest = await cryptoService.digest('SHA-256', payload)
    return bytesToHex(new Uint8Array(digest))
}
