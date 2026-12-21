import { createPublicKey, verify, type KeyObject } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { memexSignedDocumentSchema } from '@app/common/features/self-hosting/releases'

function decodeBase64Url(value: string): Buffer {
    return Buffer.from(value, 'base64url')
}

function parsePublicKey(value: string): KeyObject {
    const trimmed = value.trim()
    if (trimmed.includes('BEGIN PUBLIC KEY')) {
        return createPublicKey(trimmed)
    }
    return createPublicKey({
        key: Buffer.from(trimmed, 'base64'),
        format: 'der',
        type: 'spki',
    })
}

export async function readConfiguredValue(params: {
    inlineValue?: string
    filePath?: string
}): Promise<string | null> {
    if (params.inlineValue?.trim()) {
        return params.inlineValue.trim()
    }
    if (!params.filePath?.trim()) {
        return null
    }
    return (await readFile(params.filePath.trim(), 'utf8')).trim()
}

export function verifySignedJsonDocument(params: {
    document: unknown
    publicKey: string
    expectedKeyId?: string
}): unknown {
    const signed = memexSignedDocumentSchema.parse(params.document)
    if (params.expectedKeyId && signed.keyId !== params.expectedKeyId) {
        throw new Error(
            `Signed document key ${signed.keyId} does not match ${params.expectedKeyId}`,
        )
    }

    const payloadBytes = decodeBase64Url(signed.payload)
    const valid = verify(
        null,
        payloadBytes,
        parsePublicKey(params.publicKey),
        decodeBase64Url(signed.signature),
    )
    if (!valid) {
        throw new Error('Signed document signature is invalid')
    }

    return JSON.parse(payloadBytes.toString('utf8'))
}
