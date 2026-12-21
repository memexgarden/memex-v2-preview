import type { Plugin } from 'vite'

const RESPONSIVE_BUCKETS = [
    'motion',
    'max-4xl',
    'max-3xl',
    'max-2xl',
    'max-xl',
    'max-lg',
    'max-md',
    'max-sm',
    'sm',
    'md',
    'lg',
    'xl',
    '2xl',
    '3xl',
    '4xl',
    'container',
    'media',
] as const

type ResponsiveBucket = (typeof RESPONSIVE_BUCKETS)[number]

const UTILITY_LAYER_ORDER = [
    'utilities-base',
    ...RESPONSIVE_BUCKETS.map((bucket) => `utilities-${bucket}` as const),
    'utilities',
    ...RESPONSIVE_BUCKETS.map((bucket) => `utilities-state-${bucket}` as const),
] as const

type UtilityLayerName = (typeof UTILITY_LAYER_ORDER)[number]

export const TAILWIND_UTILITY_LAYER_DECLARATION = `@layer theme, base, components, ${UTILITY_LAYER_ORDER.join(', ')};`

const DEFAULT_TAILWIND_LAYER_DECLARATION_RE =
    /@layer\s+theme\s*,\s*base\s*,\s*components\s*,\s*utilities\s*;/

export interface CssItem {
    kind: 'block' | 'statement'
    header: string
    body: string
    raw: string
}

function skipComment(css: string, start: number): number {
    const end = css.indexOf('*/', start + 2)
    return end === -1 ? css.length : end + 2
}

function skipString(css: string, start: number): number {
    const quote = css[start]
    let i = start + 1
    while (i < css.length) {
        if (css[i] === '\\') {
            i += 2
            continue
        }
        if (css[i] === quote) {
            return i + 1
        }
        i++
    }
    return css.length
}

function findMatchingBrace(css: string, openBraceIndex: number): number {
    let depth = 1
    let i = openBraceIndex + 1
    while (i < css.length && depth > 0) {
        const ch = css[i]
        if (ch === '/' && css[i + 1] === '*') {
            i = skipComment(css, i)
            continue
        }
        if (ch === '"' || ch === "'") {
            i = skipString(css, i)
            continue
        }
        if (ch === '\\') {
            i += 2
            continue
        }
        if (ch === '{') {
            depth++
        } else if (ch === '}') {
            depth--
            if (depth === 0) {
                return i
            }
        }
        i++
    }
    return -1
}

export function parseTopLevelCssItems(css: string): CssItem[] {
    const items: CssItem[] = []
    let i = 0
    while (i < css.length) {
        while (i < css.length) {
            if (/\s/.test(css[i])) {
                i++
            } else if (css[i] === '/' && css[i + 1] === '*') {
                i = skipComment(css, i)
            } else {
                break
            }
        }
        if (i >= css.length) {
            break
        }

        const start = i
        let found: 'brace' | 'semi' | null = null
        while (i < css.length) {
            const ch = css[i]
            if (ch === '/' && css[i + 1] === '*') {
                i = skipComment(css, i)
                continue
            }
            if (ch === '"' || ch === "'") {
                i = skipString(css, i)
                continue
            }
            if (ch === '\\') {
                i += 2
                continue
            }
            if (ch === '{') {
                found = 'brace'
                break
            }
            if (ch === ';') {
                found = 'semi'
                break
            }
            i++
        }

        if (found === 'brace') {
            const header = css.slice(start, i).trim()
            const closeIndex = findMatchingBrace(css, i)
            if (closeIndex === -1) {
                items.push({
                    kind: 'statement',
                    header: '',
                    body: '',
                    raw: css.slice(start).trim(),
                })
                break
            }
            const body = css.slice(i + 1, closeIndex)
            items.push({
                kind: 'block',
                header,
                body,
                raw: css.slice(start, closeIndex + 1).trim(),
            })
            i = closeIndex + 1
        } else if (found === 'semi') {
            const raw = css.slice(start, i + 1).trim()
            items.push({ kind: 'statement', header: raw, body: '', raw })
            i++
        } else {
            const raw = css.slice(start).trim()
            if (raw) {
                items.push({ kind: 'statement', header: raw, body: '', raw })
            }
            break
        }
    }
    return items
}

function isPlainSingleClassSelector(selector: string): boolean {
    const trimmed = selector.trim()
    if (!trimmed.startsWith('.')) {
        return false
    }
    const unescaped = trimmed.replace(/\\./g, '')
    if (!unescaped.startsWith('.') || unescaped.length < 2) {
        return false
    }
    return !/[\s,:[\]>+~*()]/.test(unescaped.slice(1))
}

function parseLengthPx(value: string, unit: string): number {
    const numeric = Number.parseFloat(value)
    if (Number.isNaN(numeric)) {
        return 0
    }
    if (unit === 'rem' || unit === 'em') {
        return numeric * 16
    }
    return numeric
}

function classifyMaxWidthBucket(px: number): ResponsiveBucket {
    if (px <= 640) return 'max-sm'
    if (px <= 800) return 'max-md'
    if (px <= 1024) return 'max-lg'
    if (px <= 1280) return 'max-xl'
    if (px <= 1536) return 'max-2xl'
    if (px <= 1600) return 'max-3xl'
    return 'max-4xl'
}

function classifyMinWidthBucket(px: number): ResponsiveBucket {
    if (px < 800) return 'sm'
    if (px < 1024) return 'md'
    if (px < 1280) return 'lg'
    if (px < 1536) return 'xl'
    if (px < 1600) return '2xl'
    if (px < 2000) return '3xl'
    return '4xl'
}

function isHoverOnlyMediaQuery(header: string): boolean {
    if (!/^@media\b/i.test(header)) {
        return false
    }
    if (
        /(?:min-width|max-width|width\s*[<>]|prefers-reduced-motion|pointer\s*:\s*coarse|hover\s*:\s*none)/i.test(
            header,
        )
    ) {
        return false
    }
    return /hover\s*:\s*hover/i.test(header)
}

function classifyConditionalBucket(header: string): ResponsiveBucket | null {
    if (/^@container\b/i.test(header)) {
        return 'container'
    }
    if (!/^@media\b/i.test(header)) {
        return null
    }
    if (isHoverOnlyMediaQuery(header)) {
        return null
    }

    const maxRangeMatch = header.match(/width\s*<=?\s*([0-9.]+)\s*(rem|em|px)/i)
    if (maxRangeMatch) {
        return classifyMaxWidthBucket(
            parseLengthPx(maxRangeMatch[1], maxRangeMatch[2].toLowerCase()),
        )
    }

    const maxLegacyMatch = header.match(
        /max-width\s*:\s*([0-9.]+)\s*(rem|em|px)/i,
    )
    if (maxLegacyMatch) {
        return classifyMaxWidthBucket(
            parseLengthPx(maxLegacyMatch[1], maxLegacyMatch[2].toLowerCase()),
        )
    }

    const minRangeMatch = header.match(/width\s*>=?\s*([0-9.]+)\s*(rem|em|px)/i)
    if (minRangeMatch) {
        return classifyMinWidthBucket(
            parseLengthPx(minRangeMatch[1], minRangeMatch[2].toLowerCase()),
        )
    }

    const minLegacyMatch = header.match(
        /min-width\s*:\s*([0-9.]+)\s*(rem|em|px)/i,
    )
    if (minLegacyMatch) {
        return classifyMinWidthBucket(
            parseLengthPx(minLegacyMatch[1], minLegacyMatch[2].toLowerCase()),
        )
    }

    if (/prefers-reduced-motion/i.test(header)) {
        return 'motion'
    }

    return 'media'
}

function appendToBucket(
    buckets: Map<UtilityLayerName, string[]>,
    layer: UtilityLayerName,
    chunk: string,
) {
    let list = buckets.get(layer)
    if (!list) {
        list = []
        buckets.set(layer, list)
    }
    list.push(chunk)
}

function classifyConditionalBlock(
    item: CssItem,
    bucket: ResponsiveBucket,
    buckets: Map<UtilityLayerName, string[]>,
) {
    const children = parseTopLevelCssItems(item.body)
    const plainChildren: string[] = []
    const stateChildren: string[] = []

    for (const child of children) {
        if (
            bucket === 'motion' &&
            child.kind === 'block' &&
            /^@(?:media|container)\b/i.test(child.header)
        ) {
            const innerBucket = classifyConditionalBucket(child.header)
            if (innerBucket && innerBucket !== 'motion') {
                const innerBuckets = new Map<UtilityLayerName, string[]>()
                classifyConditionalBlock(child, innerBucket, innerBuckets)
                for (const [layer, chunks] of innerBuckets) {
                    appendToBucket(
                        buckets,
                        layer,
                        `${item.header} {\n${chunks.join('\n')}\n}`,
                    )
                }
                continue
            }
        }

        if (
            child.kind === 'block' &&
            !child.header.startsWith('@') &&
            isPlainSingleClassSelector(child.header)
        ) {
            plainChildren.push(child.raw)
        } else {
            stateChildren.push(child.raw)
        }
    }

    if (plainChildren.length > 0) {
        appendToBucket(
            buckets,
            `utilities-${bucket}`,
            `${item.header} {\n${plainChildren.join('\n')}\n}`,
        )
    }
    if (stateChildren.length > 0) {
        appendToBucket(
            buckets,
            `utilities-state-${bucket}`,
            `${item.header} {\n${stateChildren.join('\n')}\n}`,
        )
    }
}

function splitUtilitiesLayerBlock(body: string): string {
    const items = parseTopLevelCssItems(body)
    const buckets = new Map<UtilityLayerName, string[]>()

    for (const item of items) {
        if (item.kind === 'statement') {
            appendToBucket(buckets, 'utilities', item.raw)
            continue
        }

        if (!item.header.startsWith('@')) {
            const targetLayer: UtilityLayerName = isPlainSingleClassSelector(
                item.header,
            )
                ? 'utilities-base'
                : 'utilities'
            appendToBucket(buckets, targetLayer, item.raw)
            continue
        }

        const bucket = classifyConditionalBucket(item.header)
        if (!bucket) {
            appendToBucket(buckets, 'utilities', item.raw)
            continue
        }

        classifyConditionalBlock(item, bucket, buckets)
    }

    const output: string[] = []
    for (const layerName of UTILITY_LAYER_ORDER) {
        const chunks = buckets.get(layerName)
        if (chunks && chunks.length > 0) {
            output.push(`@layer ${layerName} {\n${chunks.join('\n')}\n}`)
        }
    }
    return output.join('\n')
}

function ensureLayerOrderDeclaration(css: string): string {
    if (css.includes(TAILWIND_UTILITY_LAYER_DECLARATION)) {
        return css.replace(DEFAULT_TAILWIND_LAYER_DECLARATION_RE, '')
    }
    if (DEFAULT_TAILWIND_LAYER_DECLARATION_RE.test(css)) {
        return css.replace(
            DEFAULT_TAILWIND_LAYER_DECLARATION_RE,
            TAILWIND_UTILITY_LAYER_DECLARATION,
        )
    }

    // Insert right after any leading comments, @charset, @import, or @layer
    // properties statement. Minified CSS has no full declaration to find, so it
    // gets one here too.
    let insertAt = 0
    while (insertAt < css.length) {
        if (/\s/.test(css[insertAt])) {
            insertAt++
            continue
        }
        if (css[insertAt] === '/' && css[insertAt + 1] === '*') {
            insertAt = skipComment(css, insertAt)
            continue
        }
        const rest = css.slice(insertAt)
        const leadingAtRule = rest.match(
            // `[^;{]` keeps this off the `@layer properties { … }` block.
            /^@(?:charset|import|layer\s+properties)\b[^;{]*;/i,
        )
        if (leadingAtRule) {
            insertAt += leadingAtRule[0].length
            continue
        }
        break
    }

    // `properties` comes first: declared after the utility layers, Tailwind's
    // property fallbacks would override the utilities that set them.
    return `${css.slice(0, insertAt)}\n@layer properties;\n${TAILWIND_UTILITY_LAYER_DECLARATION}\n${css.slice(insertAt)}`
}

/**
 * Splits compiled Tailwind `@layer utilities` blocks into ordered cascade
 * layers so unprefixed base utilities emitted by lazily loaded feature CSS
 * files can never override responsive (`sm:`, `md:`, `max-md:`, `@container`)
 * or state (`hover:`, `dark:`, `data-*:`) utilities from earlier stylesheets.
 */
export function transformTailwindResponsiveLayers(css: string): string {
    if (!css.includes('@layer utilities')) {
        return css
    }

    let result = ''
    let cursor = 0
    let changed = false

    const layerUtilitiesRe = /@layer\s+utilities\s*\{/g
    let match: RegExpExecArray | null

    while ((match = layerUtilitiesRe.exec(css)) !== null) {
        const matchStart = match.index
        if (matchStart < cursor) {
            continue
        }
        const openBraceIndex = matchStart + match[0].length - 1
        const closeBraceIndex = findMatchingBrace(css, openBraceIndex)
        if (closeBraceIndex === -1) {
            break
        }

        const body = css.slice(openBraceIndex + 1, closeBraceIndex)
        const rewritten = splitUtilitiesLayerBlock(body)

        result += css.slice(cursor, matchStart)
        result += rewritten
        cursor = closeBraceIndex + 1
        layerUtilitiesRe.lastIndex = cursor
        changed = true
    }

    if (!changed) {
        return css
    }

    result += css.slice(cursor)
    return ensureLayerOrderDeclaration(result)
}

export function createTailwindResponsiveLayersPlugin(): Plugin {
    return {
        name: 'tailwind-responsive-layers',
        enforce: 'pre',
        transform(code, id) {
            const cleanId = id.split('?')[0]
            if (
                !cleanId.endsWith('.css') ||
                !code.includes('@layer utilities')
            ) {
                return null
            }

            const transformed = transformTailwindResponsiveLayers(code)
            if (transformed === code) {
                return null
            }

            return {
                code: transformed,
                map: null,
            }
        },
    }
}
