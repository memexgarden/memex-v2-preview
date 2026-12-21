import { Effect } from 'effect'
import type { UIServicesDeps } from './types'
import { setupSharedServices } from '../shared'
import { AnnotationBrowserService } from '@/features/annotations/services/annotation-browser-service'
import { ContentExtractionService } from '@/features/content-extraction/services'
import { SorensenKeyboardShortcutsService } from '@/features/keyboard-shortcuts/services/sorensen-keyboard-shortcuts-service'
import { HighlightDom } from '@/features/annotations/services/highlight-dom'
import type { AnnotationHighlightingServiceInterface } from '@/features/annotations/services/types'
import type { AnnotationHighlightingService } from '@/features/annotations/services'
import { IconsServices } from '@/features/icons/services'
import { ExtensionUninstallBridgeService } from '@/features/settings/services/extension-uninstall-bridge-service'
import { BrowserLocationService } from '@/features/settings/services/browser-location-service'
import { BrowserFileService } from '@/services/browser-file'
import { ClipboardService } from '../clipboard'
import {
    fetchMobileProxiedAssetDataUri,
    getMobileProxiedAssetDataUri,
    getMobileProxiedAssetsVersion,
    shouldProxyMobileAssetUrl,
    subscribeToMobileProxiedAssets,
} from '@/features/mobile-browser/ui/mobile-asset-proxy-client'

export function buildSharedUIServices(deps: UIServicesDeps) {
    const sharedServices = setupSharedServices(deps)
    const dom = new HighlightDom(deps, sharedServices.crypto)
    let renderer: AnnotationHighlightingService | undefined
    async function getRenderer() {
        const { AnnotationHighlightingService } =
            await import('@/features/annotations/services')
        return (renderer ??= new AnnotationHighlightingService(dom, {
            logger: sharedServices.logger,
            loadUserBubbles: async () => {
                const [{ mountHighlightUserBubbles }, { ProfileCardTrigger }] =
                    await Promise.all([
                        import('@/features/annotations/ui/highlight-user-bubbles'),
                        import('@/features/profile-card/ui'),
                    ])
                return {
                    mountHighlightUserBubbles: (params) =>
                        mountHighlightUserBubbles({
                            ...params,
                            ProfileCardTrigger,
                        }),
                }
            },
        }))
    }
    const rendering: Pick<
        AnnotationHighlightingServiceInterface,
        'renderHighlights' | 'renderOneHighlight' | 'createHighlightSelector'
    > = {
        renderHighlights: (...args) =>
            Effect.flatMap(
                Effect.tryPromise({
                    try: () => getRenderer(),
                    catch: (error) => error,
                }),
                (loadedRenderer) => loadedRenderer.renderHighlights(...args),
            ),
        renderOneHighlight: (...args) =>
            Effect.flatMap(
                Effect.tryPromise({
                    try: () => getRenderer(),
                    catch: (error) => error,
                }),
                (loadedRenderer) => loadedRenderer.renderOneHighlight(...args),
            ),
        createHighlightSelector: async (...args) =>
            (await getRenderer()).createHighlightSelector(...args),
    }
    return {
        ...sharedServices,
        annotationBrowser: new AnnotationBrowserService(),
        contentExtraction: new ContentExtractionService(deps),
        keyboardShortcuts: new SorensenKeyboardShortcutsService(deps),
        annotations: Object.assign(dom, rendering),
        icons: new IconsServices({
            ...deps,
            mobileAssetProxy: {
                fetchMobileProxiedAssetDataUri,
                getMobileProxiedAssetDataUri,
                getMobileProxiedAssetsVersion,
                shouldProxyMobileAssetUrl,
                subscribeToMobileProxiedAssets,
            },
        }),
        extensionUninstallBridge: new ExtensionUninstallBridgeService(
            deps.window,
        ),
        browserLocation: new BrowserLocationService(deps.window),
        browserFile: new BrowserFileService({
            document: deps.document,
            createFileReader: () => new FileReader(),
            createObjectUrl: (blob) => URL.createObjectURL(blob),
            revokeObjectUrl: (objectUrl) => URL.revokeObjectURL(objectUrl),
        }),
        clipboard: new ClipboardService({
            clipboard: navigator.clipboard,
            document: deps.document,
            createClipboardItem:
                typeof ClipboardItem === 'undefined'
                    ? undefined
                    : (data) => new ClipboardItem(data),
        }),
    }
}
