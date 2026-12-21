import type { Plugin } from 'vite'

const KATEX_CSS_PATHS = [
    '/node_modules/katex/dist/katex.css',
    '/node_modules/katex/dist/katex.min.css',
]

function removeKatexNonWoff2FontSources(css: string) {
    return css.replace(
        /,\s*url\((?:[^)]*\.woff|[^)]*\.ttf)\)\s*format\(["']?(?:woff|truetype)["']?\)/g,
        '',
    )
}

export function createKatexWoff2OnlyCssPlugin(): Plugin {
    return {
        name: 'katex-woff2-only-css',
        enforce: 'pre',
        transform(code, id) {
            const normalizedId = id.split('?')[0].replace(/\\/g, '/')

            if (!KATEX_CSS_PATHS.some((path) => normalizedId.endsWith(path))) {
                return null
            }

            return {
                code: removeKatexNonWoff2FontSources(code),
                map: null,
            }
        },
    }
}
