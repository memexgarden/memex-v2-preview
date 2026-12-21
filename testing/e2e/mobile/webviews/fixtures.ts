import { build } from 'esbuild'
import { fileURLToPath } from 'node:url'
import type { Browser, WebApp } from '@e2e-dev/web'
import type { SavedPage } from '../../fixtures.ts'
import { PHONE_VIEWPORT } from '../../page-objects/phone-dashboard-page-object.ts'

export async function openMobileWebViews(
    app: WebApp,
    browser: Browser,
    saved: SavedPage,
    destination?: string,
) {
    await browser.setViewport(PHONE_VIEWPORT)
    await app.open('/dashboard?mobilePreview=1')
    const origin = new URL(app.baseUrl).origin
    const urls = destination ? [saved.url, destination] : [saved.url]
    if (
        urls.some(
            (url) =>
                new URL(url).protocol !== 'https:' ||
                new URL(url).origin === origin,
        )
    ) {
        throw new Error(
            'The website WebView requires a separate public HTTPS origin',
        )
    }
    await browser.addInitScript(
        ({ origin, urls }: { origin: string; urls: string[] }) => {
            if (window === top || parent !== top) return
            const article = urls.includes(location.href)
            if (
                !article &&
                (location.origin !== origin ||
                    location.pathname !== '/mobile-sidebar/')
            )
                return
            const { port1, port2 } = new MessageChannel()
            Object.assign(window, {
                ReactNativeWebView: {
                    postMessage: (data: string) => port1.postMessage(data),
                },
                __memexHostEnvironment: {
                    presentation: 'touch',
                    deviceType: 'phone',
                    capabilities: {
                        nativeShell: true,
                        nativeBrowser: true,
                        nativeKeyboardAvoidance: true,
                        nativeOAuth: false,
                        nativePurchases: false,
                        nativeRestorePurchases: false,
                        nativeShare: false,
                    },
                },
            })
            port1.onmessage = async ({ data }) => {
                if (data.event) {
                    window.dispatchEvent(
                        new CustomEvent(data.event, { detail: data.detail }),
                    )
                    return
                }
                if (!article) return
                if (document.readyState === 'loading') {
                    await new Promise((resolve) =>
                        document.addEventListener('DOMContentLoaded', resolve, {
                            once: true,
                        }),
                    )
                }
                if (data.runtimeVersion)
                    Object.assign(window, {
                        __memexSidebarRuntimeConfig: {
                            runtimeVersion: data.runtimeVersion,
                            savedUrl:
                                location.href === urls[0] ? urls[0] : undefined,
                        },
                    })
                const registry = Reflect.get(window, '__memexSidebarChunks')
                if (data.error)
                    return registry.failRequest(data.requestId, data.error)
                const script = document.createElement('script')
                script.textContent = data.source
                document.documentElement.append(script)
                script.remove()
                if (data.requestId) {
                    registry.completeRequest(data.requestId)
                    requestAnimationFrame(() =>
                        port1.postMessage('chunks-injected'),
                    )
                }
            }
            parent.postMessage(
                { type: 'connect-webview', url: location.href },
                origin,
                [port2],
            )
        },
        { origin, urls },
    )
    const bundle = await build({
        entryPoints: [fileURLToPath(new URL('./host.ts', import.meta.url))],
        bundle: true,
        write: false,
        format: 'iife',
        globalName: 'mobileHost',
        platform: 'browser',
    })
    await browser.evaluate(
        async ({ source, page, urls }) => {
            const script = document.createElement('script')
            script.textContent = source
            document.head.append(script)
            script.remove()
            const host: typeof import('./host.ts') = Reflect.get(
                window,
                'mobileHost',
            )
            await host.open(page, urls)
            return true
        },
        {
            source: bundle.outputFiles[0].text,
            urls,
            page: { url: saved.url, title: saved.title },
        },
    )
}
