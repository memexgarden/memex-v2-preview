import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { resolve } from 'node:path'
import type { Plugin } from 'vite'
import { resolveWebsiteImages } from '../../../scripts/build-tools/website-images'
import { clientDir, repoRoot } from '../paths'

// Keep the SEO renderer's Node module hooks out of Vite and React Refresh.
async function renderHomepage() {
    const { stdout } = await promisify(execFile)(
        process.execPath,
        [
            '--import',
            'tsx',
            '--input-type=module',
            '-e',
            `
            await import('./scripts/build-tools/stub-browser-imports.ts')
            const { renderWebsiteRoute } = await import('./client/touchpoints/web/website/server-render.tsx')
            const { createRequire } = await import('node:module')
            const html = renderWebsiteRoute('/').appHtml
            const files = Object.keys(createRequire(import.meta.url).cache)
                .filter(file => !file.includes('/node_modules/'))
            process.stdout.write(JSON.stringify({ html, files }))
        `,
        ],
        {
            cwd: repoRoot,
            env: {
                ...process.env,
                TSX_TSCONFIG_PATH:
                    'scripts/build-tools/tsconfig.website-seo.json',
            },
        },
    )
    return JSON.parse(stdout) as { html: string; files: string[] }
}

export function devHomepage(): Plugin {
    const app = resolve(clientDir, 'src/features/core/ui/app.css')
    const fonts = resolve(clientDir, 'src/features/ui-theme/fonts.css')
    const styles = new Map<string, string>()
    const assets = new Map<string, string>()
    let template = ''
    let rendered: ReturnType<typeof renderHomepage>
    let dependencies = new Set<string>()
    let refresh: () => void
    let dirty = false

    return {
        name: 'dev-homepage',
        apply: 'serve',
        transform(code, id) {
            // Capture Tailwind's compiled sheets before Vite turns them into HMR modules.
            if (id === app || id === fonts) styles.set(id, code)
        },
        generateBundle(_, bundle) {
            for (const asset of Object.values(bundle)) {
                if (asset.type !== 'asset') continue
                for (const source of asset.originalFileNames) {
                    assets.set(resolve(clientDir, source), '/' + asset.fileName)
                }
            }
        },
        transformIndexHtml: {
            order: 'post',
            handler(html, ctx) {
                if (ctx.path !== '/touchpoints/web/index.html') return
                template = html
            },
        },
        // Bundled dev watches source changes in Rolldown. Leave Vite's
        // normal hot updates alone and invalidate only the HTML cache.
        watchChange(id) {
            if (dependencies.has(id)) dirty = true
        },
        configureServer(server) {
            const logger = server.config.logger
            refresh = () => {
                dirty = false
                const pending = renderHomepage()
                rendered = pending
                void pending.then(
                    ({ files }) => {
                        if (rendered === pending) dependencies = new Set(files)
                    },
                    (error) => logger.error(String(error)),
                )
            }
            refresh()

            server.middlewares.use(async (req, res, next) => {
                const path = req.url?.split('?')[0]
                if (req.method !== 'GET' && req.method !== 'HEAD') return next()
                if (path === '/dev-homepage.css') {
                    res.setHeader('Content-Type', 'text/css')
                    res.setHeader('Cache-Control', 'no-store')
                    res.end([styles.get(app), styles.get(fonts)].join('\n'))
                    return
                }
                if (path !== '/' || req.url?.includes('html-proxy'))
                    return next()
                try {
                    // Rolldown generates HTML on demand. This route runs ahead
                    // of Vite's normal HTML middleware, so request its output.
                    const { bundledDev } = server.environments.client
                    if (!bundledDev) throw new Error('Expected bundled dev')
                    if (!template || dirty)
                        await bundledDev.devEngine.ensureLatestBuildOutput()
                    if (dirty) refresh()
                    const { html: content } = await rendered
                    if (!template || styles.size !== 2)
                        throw new Error('Homepage bundle missing')
                    const body = resolveWebsiteImages(
                        content,
                        clientDir,
                        assets,
                    )
                    res.setHeader('Content-Type', 'text/html; charset=utf-8')
                    res.setHeader('Cache-Control', 'no-store')
                    res.end(
                        template
                            .replace(
                                '</head>',
                                '<link id="dev-homepage-css" rel="stylesheet" href="/dev-homepage.css"></head>',
                            )
                            .replace(
                                '<div id="root"></div>',
                                () => `<div id="root">${body}</div>`,
                            ),
                    )
                } catch (error) {
                    next(error)
                }
            })
        },
    }
}
