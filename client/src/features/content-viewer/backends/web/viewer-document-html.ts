import { applyThemeModeToTarget } from '@/features/ui-theme/mode'
import { attachUiStylesToDocument } from '@/features/ui-theme/shadow-root-styles'
import type { ThemeType } from '@/features/ui-theme/types'
import {
    VIEWER_CONTENT_BRIDGE_CONFIG_GLOBAL,
    VIEWER_SOURCE_URL_META_NAME,
    type ViewerContentBridgeConfig,
} from '../../live-web-bridge'

const WEB_VIEWER_HIGHLIGHT_STYLES_ID = 'memex-web-viewer-highlight-styles'

const WEB_VIEWER_HIGHLIGHT_STYLES = `
memex-highlight {
    display: inline;
    cursor: pointer;
    pointer-events: auto;
    border-radius: 2px;
    box-decoration-break: clone;
    -webkit-box-decoration-break: clone;
}

memex-highlight.memex-highlight-focused {
    position: relative;
    z-index: 1;
}

memex-highlight.hypothesis-shape-highlight {
    display: block;
    position: absolute;
    box-sizing: border-box;
    pointer-events: auto;
}

.memex-highlight-layer {
    position: absolute;
    inset: 0;
    pointer-events: none;
}

.memex-highlight-layer .hypothesis-svg-highlight {
    pointer-events: none;
}

`

export const INLINE_YOUTUBE_THEME_OVERRIDE_STYLES_ID =
    'memex-inline-youtube-theme-overrides'

export const INLINE_YOUTUBE_THEME_OVERRIDE_STYLES = `
html,
body,
.memex-youtube-demo-surface {
    background: var(--background) !important;
    color: var(--foreground) !important;
}

.memex-youtube-demo-surface .video-title,
.memex-youtube-demo-surface h1,
.memex-youtube-demo-surface h2,
.memex-youtube-demo-surface h3 {
    color: var(--foreground) !important;
}

.memex-youtube-demo-surface .video-meta,
.memex-youtube-demo-surface p,
.memex-youtube-demo-surface span {
    color: var(--muted-foreground);
}

.memex-youtube-demo-surface #player-container-id.player-container.sticky-player {
    background: var(--background);
}
`

function buildWebViewerHighlightStyleElement(): string {
    return `<style id="${WEB_VIEWER_HIGHLIGHT_STYLES_ID}">${WEB_VIEWER_HIGHLIGHT_STYLES}</style>`
}

function escapeHtmlAttribute(value: string): string {
    return value
        .replace(/&/g, '&amp;')
        .replace(/"/g, '&quot;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
}

function escapeScriptJson(value: unknown): string {
    return JSON.stringify(value)
        .replace(/</g, '\\u003c')
        .replace(/>/g, '\\u003e')
        .replace(/&/g, '\\u0026')
        .replace(/\u2028/g, '\\u2028')
        .replace(/\u2029/g, '\\u2029')
}

function createScriptNonce(): string {
    if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
        const bytes = new Uint8Array(16)
        crypto.getRandomValues(bytes)
        return Array.from(bytes, (byte) =>
            byte.toString(16).padStart(2, '0'),
        ).join('')
    }
    if (typeof crypto !== 'undefined' && crypto.randomUUID) {
        return crypto.randomUUID().replace(/-/g, '')
    }
    return `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`
}

/** Elements of stored HTML that run code, change the base URL or navigate. */
const STORED_HTML_REMOVED_ELEMENTS = 'script, base, meta[http-equiv]'
/** Attributes whose value is a URL a stored page could make run code. */
const STORED_HTML_URL_ATTRIBUTES = [
    'href',
    'src',
    'action',
    'formaction',
    'xlink:href',
    'data',
    'poster',
    'background',
]
const EXECUTABLE_URL_PATTERN = /^(?:javascript|vbscript):/i

function isExecutableUrl(value: string): boolean {
    // Browsers ignore control characters and whitespace in a URL scheme.
    // oxlint-disable-next-line no-control-regex
    return EXECUTABLE_URL_PATTERN.test(value.replace(/[\u0000-\u0020]/g, ''))
}

function stripExecutableStoredHtmlRoot(
    root: Document | DocumentFragment,
): void {
    for (const element of Array.from(
        root.querySelectorAll(STORED_HTML_REMOVED_ELEMENTS),
    )) {
        element.remove()
    }
    for (const meta of Array.from(root.querySelectorAll('meta[name]'))) {
        if (
            meta.getAttribute('name')?.toLowerCase().trim() ===
            VIEWER_SOURCE_URL_META_NAME
        ) {
            meta.remove()
        }
    }
    for (const element of Array.from(root.querySelectorAll('*'))) {
        if (element.tagName.toLowerCase() === 'template') {
            const templateContent = (element as HTMLTemplateElement).content
            if (templateContent) {
                stripExecutableStoredHtmlRoot(templateContent)
            }
        }
        for (const attribute of Array.from(element.attributes)) {
            const name = attribute.name.toLowerCase()
            if (
                name.startsWith('on') ||
                name === 'srcdoc' ||
                (STORED_HTML_URL_ATTRIBUTES.includes(name) &&
                    isExecutableUrl(attribute.value))
            ) {
                element.removeAttribute(attribute.name)
            }
        }
    }
}

/**
 * Removes what in stored page HTML can run code or spoof viewer metadata:
 * script elements, event handler attributes, `srcdoc` documents, javascript:
 * URLs, `<base>`, `<meta http-equiv>` (refresh, CSP, cookies) and stored
 * `memex-source-url` meta tags. Stored HTML is untrusted page content; the
 * viewer renders it in an opaque sandboxed iframe (`sandbox="allow-popups
 * allow-scripts"`) with a nonce-restricted CSP that allows only the injected
 * page helper runtime to run.
 */
export function stripExecutableStoredHtml(document: Document): void {
    stripExecutableStoredHtmlRoot(document)
}

export interface BuildWebViewerSrcDocBridgeParams {
    frameId: string
    parentOrigin: string
    runtimeUrl: string
    initialTheme?: ThemeType
    includeUiStyles?: boolean
}

function buildSavedCopyRuntimeHeadInjection(params: {
    sourceUrl: string
    bridge: BuildWebViewerSrcDocBridgeParams
}): string {
    const nonce = createScriptNonce()
    const config: ViewerContentBridgeConfig = {
        frameId: params.bridge.frameId,
        parentOrigin: params.bridge.parentOrigin,
        sourceUrl: params.sourceUrl,
        applyDocumentTheme: true,
    }
    const configJson = escapeScriptJson(config)
    const cspContent = `script-src 'nonce-${nonce}'; object-src 'none'`
    return [
        `<meta http-equiv="Content-Security-Policy" content="${escapeHtmlAttribute(cspContent)}">`,
        `<base href="${escapeHtmlAttribute(params.sourceUrl)}">`,
        `<meta name="${VIEWER_SOURCE_URL_META_NAME}" content="${escapeHtmlAttribute(params.sourceUrl)}">`,
        buildWebViewerHighlightStyleElement(),
        `<script nonce="${escapeHtmlAttribute(nonce)}" data-memex-viewer-content-config="">window.${VIEWER_CONTENT_BRIDGE_CONFIG_GLOBAL}=${configJson};</script>`,
        `<script nonce="${escapeHtmlAttribute(nonce)}" data-memex-viewer-content-runtime="" src="${escapeHtmlAttribute(params.bridge.runtimeUrl)}" async></script>`,
    ].join('')
}

export function buildWebViewerSrcDoc(params: {
    html: string
    sourceUrl: string
    bridge?: BuildWebViewerSrcDocBridgeParams
}): string {
    const parsedDocument = new DOMParser().parseFromString(
        params.html,
        'text/html',
    )
    stripExecutableStoredHtml(parsedDocument)
    if (params.bridge) {
        if (params.bridge.includeUiStyles !== false) {
            attachUiStylesToDocument(parsedDocument)
        }
        if (params.bridge.initialTheme) {
            applyThemeModeToTarget(params.bridge.initialTheme, parsedDocument)
        }
        parsedDocument.head.insertAdjacentHTML(
            'afterbegin',
            buildSavedCopyRuntimeHeadInjection({
                sourceUrl: params.sourceUrl,
                bridge: params.bridge,
            }),
        )
    } else {
        parsedDocument.head.insertAdjacentHTML(
            'afterbegin',
            `${buildWebViewerHighlightStyleElement()}<base href="${escapeHtmlAttribute(params.sourceUrl)}">`,
        )
    }
    return `<!doctype html>${parsedDocument.documentElement.outerHTML}`
}

export function buildInlineViewerDocumentHtml(html: string): string {
    if (typeof DOMParser === 'undefined') {
        return html
    }

    const parsedDocument = new DOMParser().parseFromString(html, 'text/html')
    const headElements = Array.from(
        parsedDocument.head.querySelectorAll(
            'style, link[rel="stylesheet"], meta[name="memex-youtube-demo-surface"]',
        ),
    )
        .map((element) => element.outerHTML)
        .join('')

    return `${headElements}<style id="${INLINE_YOUTUBE_THEME_OVERRIDE_STYLES_ID}">${INLINE_YOUTUBE_THEME_OVERRIDE_STYLES}</style>${parsedDocument.body.innerHTML}`
}
