import {
    createCipheriv,
    createDecipheriv,
    createHash,
    randomBytes,
} from 'node:crypto'

export interface EncryptedValue {
    ciphertext: string
    iv: string
}

export class RuntimeEncryption {
    private readonly key: Buffer

    constructor(secret: string) {
        this.key = createHash('sha256').update(secret).digest()
    }

    encryptText(value: string): EncryptedValue {
        return this.encrypt(Buffer.from(value, 'utf8'))
    }

    decryptText(value: EncryptedValue): string {
        return this.decrypt(value).toString('utf8')
    }

    encrypt(value: Buffer): EncryptedValue {
        const iv = randomBytes(12)
        const cipher = createCipheriv('aes-256-gcm', this.key, iv)
        const encrypted = Buffer.concat([cipher.update(value), cipher.final()])
        const tag = cipher.getAuthTag()
        return {
            ciphertext: Buffer.concat([encrypted, tag]).toString('base64'),
            iv: iv.toString('base64'),
        }
    }

    decrypt(value: EncryptedValue): Buffer {
        const payload = Buffer.from(value.ciphertext, 'base64')
        if (payload.length < 16) throw new Error('Encrypted payload is invalid')
        const encrypted = payload.subarray(0, -16)
        const tag = payload.subarray(-16)
        const decipher = createDecipheriv(
            'aes-256-gcm',
            this.key,
            Buffer.from(value.iv, 'base64'),
        )
        decipher.setAuthTag(tag)
        return Buffer.concat([decipher.update(encrypted), decipher.final()])
    }
}
