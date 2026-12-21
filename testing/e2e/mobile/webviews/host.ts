import * as bridge from '../../../../common/src/features/mobile-browser/mobile-browser-bridge'
import * as page from '../../../../common/src/features/mobile-browser/page-bridge-protocol'

interface ScriptAsset {
    scriptUrl: string
    sha256: string
}

async function source(asset: ScriptAsset) {
    // The published manifest can contain absolute production URLs. Always
    // use the build served by this test's isolated instance.
    const path = new URL(asset.scriptUrl, location.href).pathname
    if (!path.startsWith('/sidebar-runtime/')) throw new Error(path)
    const response = await fetch(path)
    if (!response.ok) throw new Error(`Cannot load ${path}: ${response.status}`)
    const bytes = await response.arrayBuffer()
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
    const hash = btoa(String.fromCharCode(...digest))
    if (hash !== asset.sha256) throw new Error(`Runtime hash mismatch: ${path}`)
    return new TextDecoder().decode(bytes)
}

function view(label: string) {
    const frame = document.createElement('iframe')
    frame.setAttribute('aria-label', label)
    frame.style.cssText =
        'position:fixed;inset:0;width:100%;height:100%;border:0;z-index:2147483647'
    return frame
}

// Simulate only the two WebViews and their native message transport. The
// sidebar owns auth, RPC authorization, the page state and all panel UI.
export async function open(
    saved: { url: string; title: string | null },
    urls: string[],
) {
    const manifest = await (
        await fetch('/sidebar-runtime/manifest.json')
    ).json()
    const core = await source(manifest.stages.core)
    const article = view('Document content')
    article.sandbox.add('allow-scripts', 'allow-same-origin')
    const sidebar = view('Memex sidebar')
    sidebar.hidden = true
    // A native page is interactive before its tools finish downloading.
    // Wait for that first injection during setup, before a test can drag.
    let ready!: () => void
    let fail!: (error: Error) => void
    const loaded = new Promise<void>((resolve, reject) => {
        ready = resolve
        fail = reject
    })
    let sidebarPort: MessagePort
    let documentKey: string
    let articlePort: MessagePort
    function dispatch(port: MessagePort, detail: object) {
        port.postMessage({
            event: bridge.MOBILE_CONTENT_SCRIPT_NATIVE_MESSAGE_EVENT,
            detail,
        })
    }
    function relay(raw: string, fromPage: boolean) {
        if (
            typeof raw !== 'string' ||
            raw.length > page.MOBILE_PAGE_BRIDGE_MAX_MESSAGE_LENGTH
        )
            return
        const msg =
            bridge.parseMobilePageBridgeMessage(raw) ??
            bridge.parseMobileBrowserBridgeMessage(raw)
        if (!msg) return
        switch (msg.type) {
            case page.MOBILE_SIDEBAR_READY_MESSAGE_TYPE:
                if (!fromPage) article.src = saved.url
                break
            case bridge.MOBILE_CONTENT_SCRIPT_BRIDGE_READY_MESSAGE_TYPE:
                if (fromPage)
                    dispatch(sidebarPort, {
                        type: page.MOBILE_SIDEBAR_PAGE_HELPER_READY_MESSAGE_TYPE,
                        documentKey,
                    })
                break
            case page.MOBILE_PAGE_HELPER_OPEN_SIDEBAR_MESSAGE_TYPE:
                if (!fromPage) return
                sidebar.hidden = false
                dispatch(sidebarPort, {
                    ...msg,
                    type: page.MOBILE_SIDEBAR_COMMAND_MESSAGE_TYPE,
                })
                break
            case page.MOBILE_SIDEBAR_PANEL_MESSAGE_TYPE:
                if (!fromPage) sidebar.hidden = msg.request !== 'open'
                break
            case bridge.MOBILE_CONTENT_SCRIPT_RPC_EVENT_MESSAGE_TYPE:
            case bridge.MOBILE_CONTENT_SCRIPT_RPC_REQUEST_MESSAGE_TYPE:
            case bridge.MOBILE_CONTENT_SCRIPT_RPC_RESPONSE_MESSAGE_TYPE:
                if (fromPage) dispatch(sidebarPort, { ...msg, documentKey })
                else if (
                    articlePort &&
                    bridge.getMobilePageBridgeDocumentKey(msg) === documentKey
                )
                    dispatch(articlePort, msg)
                break
            case bridge.MOBILE_SIDEBAR_CHUNKS_REQUEST_MESSAGE_TYPE: {
                if (!fromPage || msg.runtimeVersion !== manifest.version) return
                const port = articlePort
                void Promise.all(
                    msg.chunkIds.map((id) =>
                        source(manifest.stages.drawer.chunks[id]),
                    ),
                )
                    .then((scripts) =>
                        port.postMessage({
                            source: scripts.join('\n'),
                            requestId: msg.requestId,
                        }),
                    )
                    .catch((error) =>
                        port.postMessage({
                            error: String(error),
                            requestId: msg.requestId,
                        }),
                    )
                break
            }
            case bridge.MOBILE_CONTENT_SCRIPT_ERROR_REPORT_MESSAGE_TYPE:
                console.error(msg.context, msg.message)
                if (msg.context?.startsWith('mobile-page-helper:page-tools-'))
                    fail(new Error(msg.message))
                break
            case bridge.MOBILE_CONTENT_SCRIPT_BRIDGE_ERROR_MESSAGE_TYPE:
                throw new Error(msg.error)
        }
    }
    window.addEventListener('message', (event) => {
        if (event.data?.type !== 'connect-webview' || !event.ports.length)
            return
        const port = event.ports[0]
        if (
            event.source === sidebar.contentWindow &&
            event.origin === location.origin
        ) {
            sidebarPort = port
            port.onmessage = (e) => relay(e.data, false)
        } else if (
            event.source === article.contentWindow &&
            event.origin !== location.origin
        ) {
            const url = event.data.url
            if (!urls.includes(url) || new URL(url).origin !== event.origin)
                return
            articlePort?.close()
            articlePort = port
            documentKey = crypto.randomUUID()
            dispatch(sidebarPort, {
                type: page.MOBILE_SIDEBAR_PAGE_CONTEXT_MESSAGE_TYPE,
                context: {
                    url,
                    title: url === saved.url ? saved.title : null,
                    savedUrl: url === saved.url ? saved.url : null,
                    documentKey,
                    canGoBack: url !== saved.url,
                    canGoForward: false,
                    isLoading: false,
                },
            })
            port.onmessage = (e) => {
                if (e.data === 'chunks-injected') ready()
                else relay(e.data, true)
            }
            port.postMessage({ source: core, runtimeVersion: manifest.version })
        }
    })
    sidebar.src = page.MOBILE_SIDEBAR_PAGE_PATH
    document.body.append(article, sidebar)
    await loaded
}
