import Module, { createRequire, registerHooks } from 'node:module'
import { resolve } from 'node:path'
import { transformSync } from 'esbuild'
import uiTestIds from '../../client/vite-plugins/ui-test-id-babel-plugin.mjs'

// The website SEO build renders pages in Node through tsx. Modules on that
// path import CSS and assets for the browser bundles (for example
// `app.css?inline` for shadow roots, or SVG icons), which Node cannot load.
// Rendering HTML needs no CSS, so a CSS module becomes an empty string, and
// an asset module becomes its file path, as a Vite asset import becomes a URL.
// tsx loads some modules through `import` and some through `require`, so both
// are covered.

const CSS_URL = /\.css(\?|$)/
const ASSET_URL = /\.(svg|png|jpe?g|gif|webp|avif|ico|woff2?|ttf|otf)(\?|$)/

function stubValue(file: string): string | null {
    if (CSS_URL.test(file)) return ''
    if (ASSET_URL.test(file))
        return file.replace(/^file:\/\//, '').replace(/\?.*$/, '')
    return null
}

registerHooks({
    load(url, context, nextLoad) {
        const value = stubValue(url)
        if (value !== null) {
            return {
                format: 'module',
                source: `export default ${JSON.stringify(value)}`,
                shortCircuit: true,
            }
        }
        return nextLoad(url, context)
    },
})

type CompiledModule = {
    exports: unknown
    _compile: (content: string, filename: string) => unknown
}

const modulePrototype = (Module as unknown as { prototype: CompiledModule })
    .prototype
const compile = modulePrototype._compile

modulePrototype._compile = function (
    this: CompiledModule,
    content: string,
    filename: string,
) {
    const value = stubValue(filename)
    if (value !== null) {
        this.exports = { __esModule: true, default: value }
        return
    }
    return compile.call(this, content, filename)
}

// The web bundle adds element IDs to shared UI. React expects those same
// attributes in the server markup and does not add them during hydration.
const projectRoot = resolve(import.meta.dirname, '../..')
const clientRequire = createRequire(resolve(projectRoot, 'client/package.json'))
const babel = createRequire(clientRequire.resolve('@rolldown/plugin-babel'))(
    '@babel/core',
)
const extensions = createRequire(import.meta.url).extensions
const loadTsx = extensions['.tsx']
extensions['.tsx'] = (mod, filename) => {
    if (!filename.startsWith(resolve(projectRoot, 'client/src') + '/')) {
        return loadTsx(mod, filename)
    }
    const result = babel.transformFileSync(filename, {
        babelrc: false,
        configFile: false,
        parserOpts: { plugins: ['typescript', 'jsx'] },
        plugins: [[uiTestIds, { projectRoot }]],
    })
    const { code } = transformSync(result.code, {
        loader: 'tsx',
        jsx: 'automatic',
        format: 'cjs',
        target: 'node22',
        sourcefile: filename,
    })
    ;(mod as NodeModule & CompiledModule)._compile(code, filename)
}
