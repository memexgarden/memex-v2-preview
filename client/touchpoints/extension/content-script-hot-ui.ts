import type {
    ContentScriptHotReloadControls,
    ContentScriptUiMountContext,
    MountedInPageUi,
} from './content-script-shared'
import {
    CONTENT_SCRIPT_HOT_UI_BUNDLE_FILE,
    CONTENT_SCRIPT_HOT_UI_POLL_INTERVAL_MS,
    CONTENT_SCRIPT_HOT_UI_STYLE_FILE,
    CONTENT_SCRIPT_HOT_UI_VERSION_FILE,
} from './content-script-hot-ui-constants'

interface HotUiModule {
    mountInPageUi(
        context: ContentScriptUiMountContext,
    ): Promise<MountedInPageUi> | MountedInPageUi
}

interface HotUiVersionManifest {
    version: string
}

export async function mountHotReloadableInPageUi(
    context: ContentScriptUiMountContext,
): Promise<MountedInPageUi> {
    const version = await getHotUiVersion()
    const moduleUrl = chrome.runtime.getURL(CONTENT_SCRIPT_HOT_UI_BUNDLE_FILE)
    const hotUiModule = (await import(
        /* @vite-ignore */ `${moduleUrl}?memexHotUiVersion=${encodeURIComponent(version)}`
    )) as unknown
    const mountInPageUi = getHotUiMountFunction(hotUiModule, version)
    syncHotUiStyles(context.shadowRoot, version)
    const mountedUi = await mountInPageUi(context)

    return {
        ...mountedUi,
        version,
    }
}

export function setupHotUiReload(
    controls: ContentScriptHotReloadControls,
): () => void {
    let isDisposed = false
    let isReloadPending = false
    let lastInitialRecoveryFailedVersion: string | null = null

    const dispose = () => {
        isDisposed = true
        window.clearInterval(pollingHandle)
        window.removeEventListener('focus', visibilityListener)
        document.removeEventListener('visibilitychange', visibilityListener)
    }

    const maybeReloadPage = async () => {
        if (isDisposed || isReloadPending) {
            return
        }

        try {
            const nextVersion = await getHotUiVersion()
            if (isDisposed || isReloadPending) {
                return
            }
            const currentVersion = controls.getCurrentUiVersion()

            if (
                nextVersion.length === 0 ||
                document.visibilityState !== 'visible' ||
                !document.hasFocus()
            ) {
                return
            }

            if (currentVersion == null) {
                const failedVersion =
                    controls.getFailedUiVersion() ??
                    lastInitialRecoveryFailedVersion
                if (failedVersion === nextVersion) {
                    return
                }

                isReloadPending = true
                try {
                    const outcome = await controls.reloadUi(
                        'initial-mount-recovery',
                    )
                    lastInitialRecoveryFailedVersion =
                        outcome.status === 'failed' ? nextVersion : null
                } finally {
                    isReloadPending = false
                }
                return
            }

            if (nextVersion === currentVersion) {
                return
            }

            isReloadPending = true
            window.location.reload()
        } catch (error) {
            if (isExtensionContextInvalidatedError(error)) {
                dispose()
                return
            }
            controls.handleReloadError(error)
        }
    }

    const pollingHandle = window.setInterval(() => {
        void maybeReloadPage()
    }, CONTENT_SCRIPT_HOT_UI_POLL_INTERVAL_MS)

    const visibilityListener = () => {
        if (document.visibilityState === 'visible') {
            void maybeReloadPage()
        }
    }

    window.addEventListener('focus', visibilityListener)
    document.addEventListener('visibilitychange', visibilityListener)

    return dispose
}

function isExtensionContextInvalidatedError(error: unknown): boolean {
    return (
        error instanceof Error &&
        error.message.includes('Extension context invalidated')
    )
}

export async function getHotUiVersion(): Promise<string> {
    const versionUrl = chrome.runtime.getURL(CONTENT_SCRIPT_HOT_UI_VERSION_FILE)
    const response = await fetch(
        `${versionUrl}?memexHotUiPoll=${Date.now().toString()}`,
        {
            cache: 'no-store',
        },
    )

    if (!response.ok) {
        throw new Error(
            `Hot UI version manifest unavailable (${response.status})`,
        )
    }

    const manifest = (await response.json()) as Partial<HotUiVersionManifest>
    if (typeof manifest.version !== 'string' || manifest.version.length === 0) {
        throw new Error('Hot UI version manifest is invalid')
    }

    return manifest.version
}

function getHotUiMountFunction(
    hotUiModule: unknown,
    version: string,
): HotUiModule['mountInPageUi'] {
    if (
        typeof hotUiModule === 'object' &&
        hotUiModule != null &&
        'mountInPageUi' in hotUiModule &&
        typeof hotUiModule.mountInPageUi === 'function'
    ) {
        return hotUiModule.mountInPageUi as HotUiModule['mountInPageUi']
    }

    const exportedKeys =
        typeof hotUiModule === 'object' && hotUiModule != null
            ? Object.keys(hotUiModule)
            : []
    const details =
        exportedKeys.length > 0 ? exportedKeys.join(', ') : '(no exports)'
    throw new Error(
        `Hot UI bundle for version ${version} is missing mountInPageUi. Exports: ${details}`,
        {
            cause: { version },
        },
    )
}

function syncHotUiStyles(shadowRoot: ShadowRoot, version: string) {
    const existingLink = shadowRoot.getElementById(
        'memex-hot-ui-dev-styles',
    ) as HTMLLinkElement | null
    const nextHref = `${chrome.runtime.getURL(CONTENT_SCRIPT_HOT_UI_STYLE_FILE)}?memexHotUiVersion=${encodeURIComponent(version)}`

    if (existingLink?.href === nextHref) {
        return
    }

    existingLink?.remove()

    const link = document.createElement('link')
    link.id = 'memex-hot-ui-dev-styles'
    link.rel = 'stylesheet'
    link.href = nextHref
    shadowRoot.prepend(link)
}
