import { MEMEX_EXTENSION_COMMANDS } from '@app/common/features/web-extension-api/command-bridge-protocol'
import type { WebExtensionServiceInterface } from '@/features/web-extension-api/services'
import type { SubstackImportInput } from '../background/types'
import type { SubstackImportBridgeServiceInterface } from './types'

const MOCK_EXTENSION_RUNTIME_ID = 'memex-mock-extension-id'

export class SubstackImportBridgeService implements SubstackImportBridgeServiceInterface {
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

    async sendStartImportCommand(input: SubstackImportInput): Promise<void> {
        const response = await this.deps.webExtension.sendCommandBridgeMessage({
            type: MEMEX_EXTENSION_COMMANDS.substackImportStart,
            ...input,
        })
        if (response.status !== 'success') {
            throw new Error(
                response.message ?? 'Substack import could not be started',
            )
        }
    }
}
