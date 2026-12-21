import type { Plugin } from 'vite'
import {
    type ShadowRootCssEdit,
    undoShadowRootCssEdits,
} from '../../src/features/ui-theme/shadow-root-css-edits'

// Asks for the shadow-root form of an inlined stylesheet:
// `theme.css?inline&memex-shadow-root`.
const SHADOW_ROOT_QUERY = /[?&]memex-shadow-root\b/
const INLINE_QUERY = /[?&]inline\b/
// Vite's `vite:css-post` output for an `?inline` stylesheet.
const INLINE_CSS_MODULE = /^export default ("(?:[^"\\]|\\.)*");?$/

const PROPERTY_RULE = /@property\s+(--[\w-]+)\s*\{([^}]*)\}/g
const INITIAL_VALUE = /initial-value\s*:\s*([^;]+)/
const FONT_FACE_RULE = /@font-face\s*\{[^}]*\}/g
const ESCAPED_CLASS_OR_REM_VALUE = /\.(?:[\w-]*\\.)+[\w-]*|(-?\d*\.?\d+)rem\b/g
const HOST_PAGE_ROOT_FONT_SIZE_PX = 16

const SHADOW_ROOT_STEPS: {
    pattern: RegExp
    replace: (match: string, groups: (string | undefined)[]) => string
}[] = [
    { pattern: FONT_FACE_RULE, replace: () => '' },
    {
        pattern: ESCAPED_CLASS_OR_REM_VALUE,
        replace: (match, [amount]) =>
            amount == null
                ? match
                : `${Number(amount) * HOST_PAGE_ROOT_FONT_SIZE_PX}px`,
    },
    {
        pattern: /:root(\[data-hide-scrollbars=[^\]]+\])/g,
        replace: (_match, [selector]) => `:host(${selector})`,
    },
    { pattern: /:root/g, replace: () => ':root, :host' },
    {
        pattern: /:is\(\.dark \*\)/g,
        replace: () => ':is(.dark *, :host(.dark) *)',
    },
    {
        pattern: /(^|[},])\s*\.dark\s*\{/g,
        replace: (_match, [before]) => `${before} .dark, :host(.dark) {`,
    },
]

export interface ShadowRootStyles {
    shadowRootCss: string
    propertyDeclarations: string[]
    fontFaceRules: string[]
    documentCssEdits: ShadowRootCssEdit[][]
}

/**
 * The stock styles target a document. Injected UI renders in a shadow root on
 * a host page, so the styles change there in four ways:
 *
 * - The theme tokens on `:root` and `.dark` also go on the shadow host, and
 *   `.dark` variants also match below a host with the `dark` class.
 * - `rem` sizes become `px`, because host pages change their root font size.
 * - `@font-face` rules are left out: shadow roots ignore them. They go on
 *   the shadow root's document instead (`fontFaceRules`), with bundled font
 *   URLs resolved against the extension at runtime.
 * - Browsers ignore `@property` inside shadow roots, so Tailwind's registered
 *   `--tw-*` properties get their initial values on every element instead
 *   (`propertyDeclarations`), in Tailwind's own `properties` layer, the way
 *   Tailwind does for browsers without `@property`.
 *
 * `documentCssEdits` turns the result back into the stock CSS, for documents
 * that the same bundle styles (`attachUiStylesToDocument`).
 */
export function toShadowRootStyles(css: string): ShadowRootStyles {
    const propertyDeclarations: string[] = []
    for (const match of css.matchAll(PROPERTY_RULE)) {
        const initialValue = INITIAL_VALUE.exec(match[2])?.[1]?.trim()
        propertyDeclarations.push(`${match[1]}: ${initialValue ?? 'initial'};`)
    }

    let shadowRootCss = css
    const documentCssEdits: ShadowRootCssEdit[][] = []
    for (const { pattern, replace } of SHADOW_ROOT_STEPS) {
        const edits: ShadowRootCssEdit[] = []
        let lengthChange = 0
        shadowRootCss = shadowRootCss.replace(
            pattern,
            (match: string, ...args: unknown[]) => {
                // The arguments after the groups are the offset and the input.
                const offset = args[args.length - 2] as number
                const groups = args.slice(0, -2) as (string | undefined)[]
                const replacement = replace(match, groups)
                if (replacement !== match) {
                    const start = offset + lengthChange
                    edits.push([start, start + replacement.length, match])
                    lengthChange += replacement.length - match.length
                }
                return replacement
            },
        )
        if (edits.length > 0) {
            documentCssEdits.unshift(edits)
        }
    }

    return {
        shadowRootCss,
        propertyDeclarations,
        fontFaceRules: css.match(FONT_FACE_RULE) ?? [],
        documentCssEdits,
    }
}

/**
 * Replaces an inlined stylesheet with its shadow-root form at build time, so
 * injected UI does not rewrite the whole stylesheet on each page boot. Runs
 * after `vite:css-post`, on the CSS string the module exported (minified in
 * production builds).
 */
export function createShadowRootStylesPlugin(): Plugin {
    return {
        name: 'memex-shadow-root-styles',
        enforce: 'post',
        transform(code, id) {
            if (!SHADOW_ROOT_QUERY.test(id)) {
                return null
            }
            const match = INLINE_QUERY.test(id)
                ? INLINE_CSS_MODULE.exec(code.trim())
                : null
            if (!match) {
                this.error(
                    `${id} is not an inlined stylesheet module; import it with \`?inline&memex-shadow-root\`.`,
                )
            }

            const css: string = JSON.parse(match[1])
            const styles = toShadowRootStyles(css)
            if (
                undoShadowRootCssEdits(
                    styles.shadowRootCss,
                    styles.documentCssEdits,
                ) !== css
            ) {
                this.error(
                    `${id}: the document CSS edits do not restore the stylesheet.`,
                )
            }

            return {
                code: Object.entries(styles)
                    .map(
                        ([name, value]) =>
                            `export const ${name} = ${JSON.stringify(value)}`,
                    )
                    .join('\n'),
                map: { mappings: '' },
            }
        },
    }
}
