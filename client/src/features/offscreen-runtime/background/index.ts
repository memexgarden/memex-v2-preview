import type { OffscreenDocumentServiceInterface } from '../types'

export const EXTENSION_OFFSCREEN_RUNTIME_DOCUMENT_PATH = 'offscreen-latex.html'

let runtimeCreation: Promise<void> | null = null

export async function hasExtensionOffscreenRuntime(
    offscreen: OffscreenDocumentServiceInterface,
): Promise<boolean> {
    const runtimeUrl = offscreen.getRuntimeUrl(
        EXTENSION_OFFSCREEN_RUNTIME_DOCUMENT_PATH,
    )
    return (await offscreen.getOffscreenDocumentUrls()).some((url) =>
        url.startsWith(runtimeUrl),
    )
}

export async function ensureExtensionOffscreenRuntime(
    offscreen: OffscreenDocumentServiceInterface,
): Promise<void> {
    if (!offscreen.isSupported()) {
        throw new Error(
            'Offscreen documents are not supported in this environment.',
        )
    }
    if (await hasExtensionOffscreenRuntime(offscreen)) {
        return
    }
    if (runtimeCreation == null) {
        runtimeCreation = (async () => {
            const urls = await offscreen.getOffscreenDocumentUrls()
            if (urls.length > 0) {
                throw new Error(
                    'Another extension offscreen document is already active.',
                )
            }
            try {
                await offscreen.createDocument(
                    EXTENSION_OFFSCREEN_RUNTIME_DOCUMENT_PATH,
                )
            } catch (error) {
                if (await hasExtensionOffscreenRuntime(offscreen)) {
                    return
                }
                throw error
            }
        })().finally(() => {
            runtimeCreation = null
        })
    }
    await runtimeCreation
}
