import type { IconKeys, IconsServiceInterface } from '../types'
import type { UIServicesDeps } from '@/services/content-script/types'
import type { MobileAssetProxy } from '@/features/mobile-browser/types'
import { ICON_EXT_PATH_REGISTRY } from '../constants'
import { LAZY_ICON_SOURCES, type LazyIconSources } from '../lazy-icon-sources'

export interface IconsServicesDeps extends UIServicesDeps {
    mobileAssetProxy: MobileAssetProxy
}

export type { IconsServiceInterface } from '../types'

export class IconsServices implements IconsServiceInterface {
    private inlinedIcons: Record<string, string> = {}
    private requestedProxiedIconUrls = new Set<string>()

    constructor(private deps: IconsServicesDeps) {}

    async initialize() {
        this.inlinedIcons = {
            ...(this.deps.inlineIcons ?? {}),
        }
    }

    private _getIconURL(icon: IconKeys): string | null {
        const iconPath = ICON_EXT_PATH_REGISTRY[icon]
        if (!iconPath) {
            return null
        }

        if (this.inlinedIcons[iconPath]) {
            return this.inlinedIcons[iconPath]
        }

        if (import.meta.env.VITE_IS_WEB_APP) {
            return iconPath
        }

        return this.deps.webExtAPIs.runtime.getURL(iconPath)
    }

    // In a mobile WebView on a third-party page the icon file is on another
    // origin, so the host page's CORS and CSP rules can block it. Such icons
    // load through the native app and render from their data: URI.
    private requestProxiedIcon(iconUrl: string) {
        if (this.requestedProxiedIconUrls.has(iconUrl)) {
            return
        }
        this.requestedProxiedIconUrls.add(iconUrl)
        this.deps.mobileAssetProxy
            .fetchMobileProxiedAssetDataUri(iconUrl)
            .catch((error: unknown) => {
                this.deps.bgModules.errorHandling.events.emitDetached({
                    type: 'captureError',
                    error,
                    options: {
                        context:
                            'Loading an icon through the mobile asset proxy',
                        errorClass: 'yellow',
                    },
                })
            })
    }

    private lazyIconSources: LazyIconSources = {
        resolve: (icon) => {
            const iconUrl = this._getIconURL(icon)
            if (
                !iconUrl ||
                !this.deps.mobileAssetProxy.shouldProxyMobileAssetUrl(iconUrl)
            ) {
                return iconUrl
            }
            const proxiedUrl =
                this.deps.mobileAssetProxy.getMobileProxiedAssetDataUri(iconUrl)
            if (!proxiedUrl) {
                queueMicrotask(() => this.requestProxiedIcon(iconUrl))
            }
            return proxiedUrl
        },
        subscribe: (listener) =>
            this.deps.mobileAssetProxy.subscribeToMobileProxiedAssets(listener),
        getVersion: () =>
            this.deps.mobileAssetProxy.getMobileProxiedAssetsVersion(),
    }

    getIconURL(icon: IconKeys): string {
        const iconUrl = this._getIconURL(icon)
        if (!iconUrl) {
            throw new Error(
                `Icon "${icon}" does not have a registered file path`,
            )
        }
        if (!this.deps.mobileAssetProxy.shouldProxyMobileAssetUrl(iconUrl)) {
            return iconUrl
        }
        const proxiedUrl =
            this.deps.mobileAssetProxy.getMobileProxiedAssetDataUri(iconUrl)
        if (proxiedUrl) {
            return proxiedUrl
        }
        // Callers of this method read the URL once, so the first call returns
        // the plain URL while the native app loads the data: URI for later.
        this.requestProxiedIcon(iconUrl)
        return iconUrl
    }

    private _allIconURLs: Record<IconKeys, string | null> | null = null

    getAllIconURLs(): Record<IconKeys, string | null> {
        if (this._allIconURLs) {
            return this._allIconURLs
        }

        const iconURLs = {} as Record<IconKeys, string | null>
        let hasProxiedIcons = false
        for (const key of Object.keys(ICON_EXT_PATH_REGISTRY)) {
            const iconUrl = this._getIconURL(key as IconKeys)
            if (
                iconUrl &&
                this.deps.mobileAssetProxy.shouldProxyMobileAssetUrl(iconUrl)
            ) {
                // Loaded on first render through LAZY_ICON_SOURCES.
                iconURLs[key as IconKeys] = null
                hasProxiedIcons = true
                continue
            }
            iconURLs[key as IconKeys] = iconUrl
        }
        if (hasProxiedIcons) {
            Object.defineProperty(iconURLs, LAZY_ICON_SOURCES, {
                value: this.lazyIconSources,
                enumerable: false,
            })
        }
        this._allIconURLs = iconURLs
        return iconURLs
    }
}
