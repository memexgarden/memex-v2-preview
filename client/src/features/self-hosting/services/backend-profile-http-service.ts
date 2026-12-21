import {
    MEMEX_PROTOCOL_VERSION,
    createMemexClientRequestHeaders,
    memexCompatibilityErrorEnvelopeSchema,
    memexCompatibilityResponseSchema,
} from '@app/common/features/self-hosting/contracts'
import { resolveMemexApiUrl } from '@app/common/features/self-hosting/endpoints'
import { memexExchangePairingCodeResponseSchema } from '@app/common/features/self-hosting/pairing'
import type { BackendProfileHttpServiceInterface } from './types'

export class BackendProfileHttpService implements BackendProfileHttpServiceInterface {
    async getCompatibility({
        publicOrigin,
        extensionVersion,
        instanceId,
    }: {
        publicOrigin: string
        extensionVersion: string
        instanceId: string
    }) {
        const response = await fetch(
            resolveMemexApiUrl(publicOrigin, 'compatibility'),
            {
                cache: 'no-store',
                headers: createMemexClientRequestHeaders({
                    clientType: 'extension',
                    clientVersion: extensionVersion,
                    protocolMin: MEMEX_PROTOCOL_VERSION,
                    protocolMax: MEMEX_PROTOCOL_VERSION,
                    instanceId,
                }),
            },
        )
        const raw = await response.json()
        return response.status === 426
            ? memexCompatibilityErrorEnvelopeSchema.parse(raw)
            : memexCompatibilityResponseSchema.parse(raw)
    }

    async exchangePairingCode({
        publicOrigin,
        instanceId,
        nonce,
        code,
    }: {
        publicOrigin: string
        instanceId: string
        nonce: string
        code: string
    }) {
        const exchange = await fetch(
            `${publicOrigin}/api/auth/extension-pairing/exchange`,
            {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ instanceId, nonce, code }),
            },
        )
        if (!exchange.ok) {
            throw new Error(
                `Pairing exchange failed with HTTP ${exchange.status}`,
            )
        }
        return memexExchangePairingCodeResponseSchema.parse(
            await exchange.json(),
        )
    }
}
