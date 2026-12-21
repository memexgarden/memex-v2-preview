type TokenCryptoKey = Awaited<ReturnType<typeof crypto.subtle.importKey>>

export type EncryptedToken = {
    ciphertext: string
    iv: string
}

function toBase64(bytes: Uint8Array): string {
    let binary = ''
    for (const byte of bytes) {
        binary += String.fromCharCode(byte)
    }
    return btoa(binary)
}

function fromBase64(value: string): Uint8Array {
    const binary = atob(value)
    return Uint8Array.from(binary, (char) => char.charCodeAt(0))
}

async function getEncryptionKey(params: {
    secret: string
    missingKeyMessage: string
}): Promise<TokenCryptoKey> {
    if (!params.secret.trim()) {
        throw new Error(params.missingKeyMessage)
    }
    const digest = await crypto.subtle.digest(
        'SHA-256',
        new TextEncoder().encode(params.secret),
    )
    return crypto.subtle.importKey('raw', digest, 'AES-GCM', false, [
        'encrypt',
        'decrypt',
    ])
}

export async function encryptToken(params: {
    token: string
    secret: string
    missingKeyMessage: string
}): Promise<EncryptedToken> {
    const iv = crypto.getRandomValues(new Uint8Array(12))
    const key = await getEncryptionKey(params)
    const encoded = new TextEncoder().encode(params.token)
    const encrypted = await crypto.subtle.encrypt(
        {
            name: 'AES-GCM',
            iv: iv.buffer.slice(
                iv.byteOffset,
                iv.byteOffset + iv.byteLength,
            ) as ArrayBuffer,
        },
        key,
        encoded.buffer.slice(
            encoded.byteOffset,
            encoded.byteOffset + encoded.byteLength,
        ) as ArrayBuffer,
    )
    return {
        ciphertext: toBase64(new Uint8Array(encrypted)),
        iv: toBase64(iv),
    }
}

export async function decryptToken(
    encrypted: EncryptedToken,
    params: { secret: string; missingKeyMessage: string },
): Promise<string> {
    const key = await getEncryptionKey(params)
    const iv = fromBase64(encrypted.iv)
    const ciphertext = fromBase64(encrypted.ciphertext)
    const decrypted = await crypto.subtle.decrypt(
        {
            name: 'AES-GCM',
            iv: iv.buffer.slice(
                iv.byteOffset,
                iv.byteOffset + iv.byteLength,
            ) as ArrayBuffer,
        },
        key,
        ciphertext.buffer.slice(
            ciphertext.byteOffset,
            ciphertext.byteOffset + ciphertext.byteLength,
        ) as ArrayBuffer,
    )
    return new TextDecoder().decode(decrypted)
}
