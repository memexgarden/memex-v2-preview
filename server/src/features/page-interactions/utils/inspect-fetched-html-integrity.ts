import {
    parseHtmlIntoChunks,
    type HtmlChunk,
} from '@app/common/features/page-interactions/html-parsing'

import {
    createWordContainmentMeasure,
    tokenizeWords,
} from './measure-word-containment'
import { hasSubstackPaywallElement } from './select-page-like-save-html'
import type { WebFetchFailureReason } from './save-content-entity-shared'

const HIDDEN_CONTENT_SELECTOR =
    'script, style, noscript, template, head, nav, header, footer, aside, form, svg, [hidden], [aria-hidden="true"]'
const CONTENT_ROOT_SELECTORS = ['article', 'main', '[role="main"]']
const HEADING_CHUNK_TYPES = new Set([
    'header1',
    'header2',
    'header3',
    'header4',
    'header5',
    'header6',
])
const HEAD_WINDOW_CHARACTERS = 800
const MIDDLE_WINDOW_CHARACTERS = 500
const MIDDLE_WINDOW_MIN_CHARACTERS = 1_600
const TAIL_WINDOW_CHARACTERS = 700
const TAIL_WINDOW_MIN_CHARACTERS = 1_200
const JSON_LD_MAX_DEPTH = 8

const LOGIN_PATH_SEGMENTS = new Set([
    'login',
    'signin',
    'sso',
    'oauth',
    'oauth2',
])
const CHALLENGE_PATH_SEGMENTS = new Set(['consent', 'captcha', 'verify'])
const PAYWALL_PATH_SEGMENTS = new Set(['subscribe'])
const LOCALE_PATH_SEGMENT = /^[a-z]{2}(?:[-_][a-z]{2,4})?$/i

type TextNode = {
    nodeType: number
    textContent: string | null
    childNodes: ArrayLike<TextNode>
}

export type FetchedHtmlIntegrity = {
    visibleTextWords: number
    declaredArticleBodyWords: number | null
    declaredBodyContainment: number | null
    declaresNotAccessibleForFree: boolean
    hasSubstackPaywall: boolean
    hasEmptyArticleTag: boolean
    extractedChunkCount: number
    extractedProseChars: number
    contentSource: 'main-content' | 'body'
    contentChars: number
    contentWindows: { head: string; middle?: string; tail?: string }
}

export function isHeadingChunk(chunk: HtmlChunk): boolean {
    return HEADING_CHUNK_TYPES.has(chunk.elementType)
}

/** Text of all text nodes below the node, separated by single spaces. */
export function getNodeText(root: TextNode): string {
    const parts: string[] = []
    const stack: TextNode[] = [root]
    while (stack.length > 0) {
        const node = stack.pop()!
        if (node.nodeType === 3) {
            parts.push(node.textContent ?? '')
            continue
        }
        for (let index = node.childNodes.length - 1; index >= 0; index -= 1) {
            stack.push(node.childNodes[index])
        }
    }
    return parts.join(' ').replace(/\s+/g, ' ').trim()
}

function collectJsonLdSignals(
    value: unknown,
    signals: { articleBody?: string; notAccessibleForFree: boolean },
    depth = 0,
): void {
    if (depth > JSON_LD_MAX_DEPTH || value === null) return
    if (Array.isArray(value)) {
        value.forEach((item) => collectJsonLdSignals(item, signals, depth + 1))
        return
    }
    if (typeof value !== 'object') return

    const record = value as Record<string, unknown>
    const articleBody = record.articleBody
    if (
        typeof articleBody === 'string' &&
        articleBody.length > (signals.articleBody?.length ?? 0)
    ) {
        signals.articleBody = articleBody
    }
    const accessibleForFree = record.isAccessibleForFree
    if (
        accessibleForFree === false ||
        (typeof accessibleForFree === 'string' &&
            accessibleForFree.trim().toLowerCase() === 'false')
    ) {
        signals.notAccessibleForFree = true
    }
    Object.values(record).forEach((item) =>
        collectJsonLdSignals(item, signals, depth + 1),
    )
}

function getContentWindows(
    text: string,
): FetchedHtmlIntegrity['contentWindows'] {
    const middleStart = Math.max(
        0,
        Math.floor(text.length / 2 - MIDDLE_WINDOW_CHARACTERS / 2),
    )
    return {
        head: text.slice(0, HEAD_WINDOW_CHARACTERS),
        ...(text.length > MIDDLE_WINDOW_MIN_CHARACTERS
            ? {
                  middle: text.slice(
                      middleStart,
                      middleStart + MIDDLE_WINDOW_CHARACTERS,
                  ),
              }
            : {}),
        ...(text.length > TAIL_WINDOW_MIN_CHARACTERS
            ? { tail: text.slice(-TAIL_WINDOW_CHARACTERS) }
            : {}),
    }
}

/**
 * Self-contradiction signals of a fetched page, measured on its visible text
 * without the save cleaner: the structured data's declared article body
 * against the visible text, paywall markers, and how much body the extractor
 * finds. Also returns excerpts of the visible main content for the page check.
 */
export async function inspectFetchedHtmlIntegrity(
    html: string,
): Promise<FetchedHtmlIntegrity> {
    const { parseHTML } = await import('linkedom')
    const { document } = parseHTML(html)
    const jsonLdSignals: {
        articleBody?: string
        notAccessibleForFree: boolean
    } = { notAccessibleForFree: false }
    document.querySelectorAll('script').forEach((script) => {
        const type = script.getAttribute('type')?.trim().toLowerCase()
        if (!type?.startsWith('application/ld+json')) return
        try {
            collectJsonLdSignals(
                JSON.parse(script.textContent ?? ''),
                jsonLdSignals,
            )
        } catch {
            // Malformed structured data is no signal either way.
        }
    })
    document
        .querySelectorAll(HIDDEN_CONTENT_SELECTOR)
        .forEach((element) => element.remove())

    // linkedom can return a document without a root element for some pages.
    const body = document.body ?? document.documentElement
    const bodyText = body ? getNodeText(body) : ''
    const bodyWords = tokenizeWords(bodyText)
    const contentRoot = CONTENT_ROOT_SELECTORS.map((selector) =>
        document.querySelector(selector),
    ).find((element) => element && getNodeText(element))
    const contentText = contentRoot ? getNodeText(contentRoot) : bodyText
    const firstArticle = document.querySelector('article')
    const chunks = document.body ? parseHtmlIntoChunks(document) : []
    const declaredBodyWords = jsonLdSignals.articleBody
        ? tokenizeWords(jsonLdSignals.articleBody.replace(/<[^>]*>/g, ' '))
        : null

    return {
        visibleTextWords: bodyWords.length,
        declaredArticleBodyWords: declaredBodyWords?.length ?? null,
        declaredBodyContainment: declaredBodyWords
            ? createWordContainmentMeasure(bodyWords)(declaredBodyWords)
            : null,
        declaresNotAccessibleForFree: jsonLdSignals.notAccessibleForFree,
        hasSubstackPaywall: hasSubstackPaywallElement(html),
        hasEmptyArticleTag: firstArticle ? !getNodeText(firstArticle) : false,
        extractedChunkCount: chunks.length,
        extractedProseChars: chunks
            .filter((chunk) => !isHeadingChunk(chunk))
            .reduce((total, chunk) => total + chunk.text.length, 0),
        contentSource: contentRoot ? 'main-content' : 'body',
        contentChars: contentText.length,
        contentWindows: getContentWindows(contentText),
    }
}

function getPathSegments(url: URL): string[] {
    return url.pathname
        .split('/')
        .filter(Boolean)
        .map((segment) => segment.toLowerCase())
}

function normalizePathSegment(segment: string): string {
    return segment.replace(/\.[a-z]+$/, '').replace(/[-_]/g, '')
}

/**
 * Checks where the fetch was redirected. Fails a redirect to a login, consent
 * or challenge page; unless `explicitBarriersOnly`, also a redirect to a
 * subscribe page or from a deep page to the site or locale root.
 */
export function checkFetchRedirect(params: {
    requestedUrl: string
    finalUrl: string
    explicitBarriersOnly: boolean
}): {
    redirected: boolean
    failure?: { reasonCode: WebFetchFailureReason; message: string }
} {
    let requested: URL
    let final: URL
    try {
        requested = new URL(params.requestedUrl)
        final = new URL(params.finalUrl)
    } catch {
        return { redirected: false }
    }
    const comparable = (url: URL) =>
        `${url.host}${url.pathname.replace(/\/+$/, '')}${url.search}`
    if (comparable(requested) === comparable(final)) {
        return { redirected: false }
    }

    const requestedSegments = getPathSegments(requested)
    const requestedNames = new Set(requestedSegments.map(normalizePathSegment))
    const finalSegments = getPathSegments(final)
    const finalNames = finalSegments
        .map(normalizePathSegment)
        .filter((name) => !requestedNames.has(name))
    if (final.host !== requested.host) {
        finalNames.push(
            normalizePathSegment(final.hostname.split('.')[0] ?? ''),
        )
    }
    const landsOn = (names: Set<string>) =>
        finalNames.some((name) => names.has(name))

    if (landsOn(LOGIN_PATH_SEGMENTS)) {
        return {
            redirected: true,
            failure: {
                reasonCode: 'login_redirect',
                message: 'The page fetch was redirected to a login page',
            },
        }
    }
    if (landsOn(CHALLENGE_PATH_SEGMENTS)) {
        return {
            redirected: true,
            failure: {
                reasonCode: 'challenge_redirect',
                message:
                    'The page fetch was redirected to a consent or verification page',
            },
        }
    }
    if (params.explicitBarriersOnly) {
        return { redirected: true }
    }
    if (landsOn(PAYWALL_PATH_SEGMENTS)) {
        return {
            redirected: true,
            failure: {
                reasonCode: 'paywall_redirect',
                message: 'The page fetch was redirected to a subscribe page',
            },
        }
    }
    if (
        requestedSegments.length >= 2 &&
        (finalSegments.length === 0 ||
            (finalSegments.length === 1 &&
                LOCALE_PATH_SEGMENT.test(finalSegments[0])))
    ) {
        return {
            redirected: true,
            failure: {
                reasonCode: 'root_redirect',
                message: 'The page fetch was redirected to the site root',
            },
        }
    }
    return { redirected: true }
}
