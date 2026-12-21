import { memexCreatePairingCodeResponseSchema } from '@app/common/features/self-hosting/pairing'
import type { ExtensionPairingServiceInterface } from '../types'

export class ExtensionPairingService implements ExtensionPairingServiceInterface {
    constructor(private readonly fetch: typeof globalThis.fetch) {}

    async createCode({
        publicOrigin,
        extensionId,
        instanceId,
        nonce,
        session,
    }: Parameters<ExtensionPairingServiceInterface['createCode']>[0]) {
        const response = await this.fetch(
            `${publicOrigin}/api/auth/extension-pairing/code`,
            {
                method: 'POST',
                headers: {
                    Authorization: `Bearer ${session.accessToken}`,
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({
                    extensionId,
                    instanceId,
                    nonce,
                    session: {
                        accessToken: session.accessToken,
                        refreshToken: session.refreshToken,
                        expiresAt: session.expiresAt,
                    },
                }),
            },
        )
        if (!response.ok) {
            throw new Error(
                `The server rejected pairing (HTTP ${response.status})`,
            )
        }
        return memexCreatePairingCodeResponseSchema.parse(await response.json())
    }
}
