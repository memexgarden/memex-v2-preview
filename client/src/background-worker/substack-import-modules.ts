import { SubstackImportBackground } from '@/features/substack-import/background'
import { SubstackImportBrowserService } from '@/features/substack-import/services/substack-import-browser-service'
import { SubstackImportHttpService } from '@/features/substack-import/services/substack-import-http-service'
import { isExtensionCommandBridgeSender } from '@/features/web-extension-api/background/command-bridge'
import type { BackgroundModuleDeps } from './common'

export function setupSubstackImportBackground(deps: BackgroundModuleDeps) {
    return new SubstackImportBackground({
        services: deps.services,
        loadParser: () => import('@/features/substack2markdown/browser'),
        browserService: new SubstackImportBrowserService({
            webExtension: deps.webExtAPIs,
            isTrustedSender: (sender) =>
                isExtensionCommandBridgeSender(
                    sender,
                    deps.webExtAPIs.runtime.id,
                ),
        }),
        httpService: new SubstackImportHttpService({
            fetch: globalThis.fetch.bind(globalThis),
        }),
    })
}
