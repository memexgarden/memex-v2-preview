import {
    documentCssEdits as themeDocumentCssEdits,
    fontFaceRules as themeFontFaceRules,
    propertyDeclarations as themePropertyDeclarations,
    shadowRootCss as themeShadowRootCss,
} from '@/features/core/ui/theme.css?inline&memex-shadow-root'
import {
    documentCssEdits as resultCardContentDocumentCssEdits,
    fontFaceRules as resultCardContentFontFaceRules,
    propertyDeclarations as resultCardContentPropertyDeclarations,
    shadowRootCss as resultCardContentShadowRootCss,
} from '@/features/search/ui/result-cards/result-card-content.css?inline&memex-shadow-root'
import { getUiChunkSheetRegistry, type UiChunkSheet } from './chunk-sheets'
import { resolveExtensionResourceUrl } from './font-loader'
import { undoShadowRootCssEdits } from './shadow-root-css-edits'

const STYLE_ATTRIBUTE = 'data-memex-ui-styles'
const CHUNK_STYLE_ATTRIBUTE = 'data-memex-ui-chunk-styles'
const FONT_FACES_STYLE_ATTRIBUTE = 'data-memex-ui-font-faces'
const ROOT_RELATIVE_URL = /url\(\s*["']?\/(?!\/)([^"')]+)["']?\s*\)/g

let shadowRootCss: string | null = null

// The roots and documents that hold the styles, which every chunk sheet that
// registers later has to reach as well.
const styledShadowRoots = new Set<WeakRef<ShadowRoot>>()
const styledDocuments = new Set<WeakRef<Document>>()
const appliedChunkSheets = new WeakMap<object, Set<UiChunkSheet>>()
let isListeningForChunkSheets = false

/**
 * The stock styles target a document; injected UI renders in a shadow root on
 * a host page. The build changes the styles for shadow roots
 * (`build-config/plugins/shadow-root-styles.ts`); this joins the parts.
 */
function getShadowRootCss(): string {
    if (shadowRootCss != null) {
        return shadowRootCss
    }

    const declarations = [
        ...themePropertyDeclarations,
        ...resultCardContentPropertyDeclarations,
    ]
    shadowRootCss = `${themeShadowRootCss}${resultCardContentShadowRootCss}\n@layer properties { *, ::before, ::after, ::backdrop { ${declarations.join(' ')} } }\n`
    return shadowRootCss
}

function attachFontFacesToDocument(targetDocument: Document): void {
    if (
        targetDocument.querySelector(`style[${FONT_FACES_STYLE_ATTRIBUTE}]`) !=
        null
    ) {
        return
    }

    const fontFacesCss = [
        ...themeFontFaceRules,
        ...resultCardContentFontFaceRules,
    ]
        .map((rule) =>
            rule.replace(ROOT_RELATIVE_URL, (_url, path: string) => {
                return `url("${resolveExtensionResourceUrl(path)}")`
            }),
        )
        .join('\n')

    const style = targetDocument.createElement('style')
    style.setAttribute(FONT_FACES_STYLE_ATTRIBUTE, 'true')
    style.textContent = fontFacesCss
    ;(targetDocument.head ?? targetDocument.documentElement).appendChild(style)
}

function createChunkSheetNode(
    targetDocument: Document,
    sheet: UiChunkSheet,
    isShadowRoot: boolean,
): HTMLStyleElement | HTMLLinkElement {
    if ('href' in sheet) {
        const link = targetDocument.createElement('link')
        link.rel = 'stylesheet'
        link.href = sheet.href
        link.setAttribute(CHUNK_STYLE_ATTRIBUTE, 'true')
        return link
    }

    const style = targetDocument.createElement('style')
    style.setAttribute(CHUNK_STYLE_ATTRIBUTE, 'true')
    style.textContent = isShadowRoot
        ? `${sheet.css}\n@layer properties { *, ::before, ::after, ::backdrop { ${sheet.propertyDeclarations.join(' ')} } }\n`
        : undoShadowRootCssEdits(sheet.css, sheet.documentCssEdits)
    return style
}

/** Puts a chunk sheet after the foundation styles of a root or document. */
function applyChunkSheet(
    target: ShadowRoot | Document,
    sheet: UiChunkSheet,
): void {
    let applied = appliedChunkSheets.get(target)
    if (applied?.has(sheet)) {
        return
    }
    if (applied == null) {
        applied = new Set()
        appliedChunkSheets.set(target, applied)
    }
    applied.add(sheet)

    const isShadowRoot = !('head' in target)
    const node = createChunkSheetNode(
        isShadowRoot ? target.ownerDocument : target,
        sheet,
        isShadowRoot,
    )
    const parent = isShadowRoot ? target : target.head
    // After the sheets applied so far, so a sheet that registers later (a
    // newer runtime version on the same page) wins over an older one.
    const chunkNodes = parent.querySelectorAll(`[${CHUNK_STYLE_ATTRIBUTE}]`)
    const foundation =
        chunkNodes[chunkNodes.length - 1] ??
        parent.querySelector(`style[${STYLE_ATTRIBUTE}]`)
    if (foundation != null) {
        foundation.after(node)
    } else {
        parent.prepend(node)
    }
}

function forEachLive<T extends object>(
    refs: Set<WeakRef<T>>,
    callback: (live: T) => void,
): void {
    for (const ref of refs) {
        const live = ref.deref()
        if (live == null) {
            refs.delete(ref)
        } else {
            callback(live)
        }
    }
}

/**
 * Applies every registered chunk sheet to a shadow root or document, and
 * every sheet that a lazy chunk registers later. The build appends each
 * chunk's registration (`build-config/plugins/chunk-utilities.ts`).
 */
function followChunkSheets(target: ShadowRoot | Document): void {
    const registry = getUiChunkSheetRegistry()
    if (!isListeningForChunkSheets) {
        isListeningForChunkSheets = true
        registry.listeners.push((sheet) => {
            forEachLive(styledShadowRoots, (root) =>
                applyChunkSheet(root, sheet),
            )
            forEachLive(styledDocuments, (styled) =>
                applyChunkSheet(styled, sheet),
            )
        })
    }

    if ('head' in target) {
        styledDocuments.add(new WeakRef(target))
    } else {
        styledShadowRoots.add(new WeakRef(target))
    }
    for (const sheet of registry.sheets) {
        applyChunkSheet(target, sheet)
    }
}

function attachFoundationToShadowRoot(shadowRoot: ShadowRoot): boolean {
    attachFontFacesToDocument(shadowRoot.ownerDocument)

    if (shadowRoot.querySelector(`style[${STYLE_ATTRIBUTE}]`) != null) {
        return false
    }

    const style = document.createElement('style')
    style.setAttribute(STYLE_ATTRIBUTE, 'true')
    style.textContent = getShadowRootCss()
    shadowRoot.prepend(style)
    return true
}

/**
 * Adds the Tailwind and coss styles to a shadow root that renders Memex UI.
 * Pages and documents that Memex owns import `app.css` directly instead.
 */
export function attachUiStylesToShadowRoot(shadowRoot: ShadowRoot): void {
    if (attachFoundationToShadowRoot(shadowRoot)) {
        followChunkSheets(shadowRoot)
    }
}

/**
 * Adds the Tailwind and coss styles to a document Memex renders into but does
 * not load through a bundled entry, such as the content viewer's iframe.
 * Never call this on a host page document; injected UI uses a shadow root.
 */
export function attachUiStylesToDocument(targetDocument: Document): void {
    if (
        targetDocument.head.querySelector(`style[${STYLE_ATTRIBUTE}]`) != null
    ) {
        return
    }

    const style = targetDocument.createElement('style')
    style.setAttribute(STYLE_ATTRIBUTE, 'true')
    style.textContent =
        undoShadowRootCssEdits(themeShadowRootCss, themeDocumentCssEdits) +
        undoShadowRootCssEdits(
            resultCardContentShadowRootCss,
            resultCardContentDocumentCssEdits,
        )
    targetDocument.head.prepend(style)
    followChunkSheets(targetDocument)
}

/** Resolves a stock token for APIs on host pages without styling that page. */
export function readUiCssVariable(
    name: string,
    targetDocument: Document,
): string {
    const host = targetDocument.createElement('div')
    host.hidden = true
    const shadow = host.attachShadow({ mode: 'closed' })
    // Only the tokens are read, which the foundation holds.
    attachFoundationToShadowRoot(shadow)
    targetDocument.documentElement.append(host)
    try {
        return targetDocument
            .defaultView!.getComputedStyle(host)
            .getPropertyValue(name)
            .trim()
    } finally {
        host.remove()
    }
}
