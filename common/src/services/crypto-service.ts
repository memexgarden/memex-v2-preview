export interface CryptoServiceInterface {
    randomBytes(length: number): Uint8Array
    digest(
        algorithm: AlgorithmIdentifier,
        data: BufferSource,
    ): Promise<ArrayBuffer>
}

export class CryptoService implements CryptoServiceInterface {
    constructor(private readonly cryptoApi: Crypto) {}

    randomBytes(length: number): Uint8Array {
        if (!Number.isInteger(length) || length <= 0) {
            throw new Error('length must be a positive integer')
        }

        const bytes = new Uint8Array(length)
        this.cryptoApi.getRandomValues(bytes)
        return bytes
    }

    digest(
        algorithm: AlgorithmIdentifier,
        data: BufferSource,
    ): Promise<ArrayBuffer> {
        if (!this.cryptoApi.subtle) {
            throw new Error('crypto.subtle is not available for hashing')
        }
        return this.cryptoApi.subtle.digest(algorithm, data)
    }
}
