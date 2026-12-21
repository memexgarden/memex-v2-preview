import { resolve } from 'node:path'
import process from 'node:process'
import { build } from 'vite'

// Use the web entry and real React Compiler, with the captured demo library.
// A separate output directory keeps this independent of a running dev server.
const output = process.env.MEMEX_WEB_OUT_DIR
if (
    !output ||
    !resolve(output).startsWith(resolve('.cache/render-benchmark') + '/')
) {
    throw new Error('Expected an isolated dashboard benchmark output directory')
}
process.env.MEMEX_WEB_OUT_DIR = resolve(output)
process.env.BUILD_TARGET = 'web'
process.env.MEMEX_DISABLE_SENTRY = '1'
process.env.MEMEX_PUBLIC_ORIGIN = 'http://localhost:3002'
process.env.VITE_MEMEX_PUBLISHABLE_KEY = 'offline-dashboard-benchmark'
await build({
    configFile: resolve('client/touchpoints/web/vite.config.ts'),
    mode: 'benchmark',
    logLevel: 'error',
    define: { 'process.env.NODE_ENV': JSON.stringify('production') },
    build: { minify: true, sourcemap: false },
})
