import type {
    VertexEmbeddingResponse,
    VertexEmbeddingServiceInterface,
    VertexServiceUsageMode,
    VertexServiceUsageResponse,
} from './types.ts'

export class VertexEmbeddingService implements VertexEmbeddingServiceInterface {
    constructor(
        private readonly config: {
            projectId: string
            clientEmail: string
            privateKey: string
        },
        private readonly fetch: typeof globalThis.fetch,
        private readonly subtleCrypto: SubtleCrypto,
        private readonly now: () => number,
    ) {}

    async inspectServiceUsage(
        mode: VertexServiceUsageMode,
    ): Promise<VertexServiceUsageResponse> {
        const accessToken = await this.createGoogleAccessToken()
        const url = `https://serviceusage.googleapis.com/v1/projects/${this.config.projectId}/services/aiplatform.googleapis.com${
            mode === 'enable' ? ':enable' : ''
        }`
        const response = await this.fetch(url, {
            method: mode === 'enable' ? 'POST' : 'GET',
            headers: {
                Authorization: `Bearer ${accessToken}`,
                'Content-Type': 'application/json',
            },
        })

        return {
            request: {
                projectId: this.config.projectId,
                vertexServiceUsage: mode,
            },
            ...(await this.toDiagnosticResponse(response)),
        }
    }

    async requestEmbedding(input: {
        model: string
        content: string
        dimensions?: number
    }): Promise<VertexEmbeddingResponse> {
        const accessToken = await this.createGoogleAccessToken()
        const request = {
            instances: [{ content: input.content }],
            parameters:
                input.dimensions != null
                    ? { outputDimensionality: input.dimensions }
                    : {},
        }
        const response = await this.fetch(
            `https://us-central1-aiplatform.googleapis.com/v1/projects/${this.config.projectId}/locations/us-central1/publishers/google/models/${input.model}:predict`,
            {
                method: 'POST',
                headers: {
                    Authorization: `Bearer ${accessToken}`,
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify(request),
            },
        )

        return {
            request,
            ...(await this.toDiagnosticResponse(response)),
        }
    }

    private async createGoogleAccessToken(): Promise<string> {
        const nowSeconds = Math.floor(this.now() / 1000)
        const unsignedToken = `${this.base64UrlEncode(
            JSON.stringify({
                alg: 'RS256',
                typ: 'JWT',
            }),
        )}.${this.base64UrlEncode(
            JSON.stringify({
                iss: this.config.clientEmail,
                scope: 'https://www.googleapis.com/auth/cloud-platform',
                aud: 'https://oauth2.googleapis.com/token',
                iat: nowSeconds,
                exp: nowSeconds + 3600,
            }),
        )}`
        const key = await this.subtleCrypto.importKey(
            'pkcs8',
            this.pemToArrayBuffer(this.config.privateKey),
            {
                name: 'RSASSA-PKCS1-v1_5',
                hash: 'SHA-256',
            },
            false,
            ['sign'],
        )
        const signature = await this.subtleCrypto.sign(
            'RSASSA-PKCS1-v1_5',
            key,
            new TextEncoder().encode(unsignedToken),
        )
        const assertion = `${unsignedToken}.${this.base64UrlEncode(
            new Uint8Array(signature),
        )}`
        const response = await this.fetch(
            'https://oauth2.googleapis.com/token',
            {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/x-www-form-urlencoded',
                },
                body: new URLSearchParams({
                    grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
                    assertion,
                }),
            },
        )
        const body = (await response.json()) as { access_token?: string }
        if (!response.ok || !body.access_token) {
            throw new Error(
                `Failed to get Google access token: ${JSON.stringify(body)}`,
            )
        }

        return body.access_token
    }

    private async toDiagnosticResponse(
        response: Response,
    ): Promise<{ status: number; ok: boolean; body: unknown }> {
        const text = await response.text()
        let body: unknown
        try {
            body = JSON.parse(text)
        } catch {
            body = text
        }

        return {
            status: response.status,
            ok: response.ok,
            body,
        }
    }

    private base64UrlEncode(input: Uint8Array | string): string {
        const bytes =
            typeof input === 'string' ? new TextEncoder().encode(input) : input
        let binary = ''
        for (const byte of bytes) {
            binary += String.fromCharCode(byte)
        }
        return btoa(binary)
            .replaceAll('+', '-')
            .replaceAll('/', '_')
            .replaceAll('=', '')
    }

    private pemToArrayBuffer(pem: string): ArrayBuffer {
        const base64 = pem
            .replace('-----BEGIN PRIVATE KEY-----', '')
            .replace('-----END PRIVATE KEY-----', '')
            .replaceAll(/\s+/g, '')
        const binary = atob(base64)
        const bytes = new Uint8Array(binary.length)
        for (let index = 0; index < binary.length; index += 1) {
            bytes[index] = binary.charCodeAt(index)
        }
        return bytes.buffer
    }
}
