import { MEMEX_EXTENSION_COMMANDS } from '@app/common/features/web-extension-api/command-bridge-protocol'
import type { WebExtensionServiceInterface } from '@/features/web-extension-api/types'

const MOCK_EXTENSION_RUNTIME_ID = 'memex-mock-extension-id'

export interface KindleImportBridgeServiceInterface {
    canUseDirectExtensionRuntime(): boolean
    sendStartLoginCommand(input: {
        marketplaceDomain?: string
        syncsPerDay: number
    }): Promise<void>
    sendForceSyncCommand(input?: { marketplaceDomain?: string }): Promise<void>
}

export class KindleImportBridgeService implements KindleImportBridgeServiceInterface {
    constructor(
        private readonly deps: {
            webExtension: WebExtensionServiceInterface
        },
    ) {}

    /**
     * True inside the extension (its pages and content scripts), where the
     * background modules are reachable directly.
     */
    canUseDirectExtensionRuntime(): boolean {
        return this.deps.webExtension.hasRuntimeId({
            excludedIds: [MOCK_EXTENSION_RUNTIME_ID],
        })
    }

    async sendStartLoginCommand(input: {
        marketplaceDomain?: string
        syncsPerDay: number
    }): Promise<void> {
        const response = await this.deps.webExtension.sendCommandBridgeMessage({
            type: MEMEX_EXTENSION_COMMANDS.kindleImportStartLogin,
            ...(input.marketplaceDomain
                ? { marketplaceDomain: input.marketplaceDomain }
                : {}),
            syncsPerDay: input.syncsPerDay,
        })
        if (response.status !== 'success') {
            throw new Error(
                response.message ?? 'Kindle login flow could not be started',
            )
        }
    }

    async sendForceSyncCommand(input?: {
        marketplaceDomain?: string
    }): Promise<void> {
        const response = await this.deps.webExtension.sendCommandBridgeMessage({
            type: MEMEX_EXTENSION_COMMANDS.kindleImportForceSync,
            ...(input?.marketplaceDomain
                ? { marketplaceDomain: input.marketplaceDomain }
                : {}),
        })
        if (response.status !== 'success') {
            throw new Error(
                response.message ?? 'Kindle sync could not be started',
            )
        }
    }
}
