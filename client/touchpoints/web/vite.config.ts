import { resolve } from 'path'
import { defineConfig, normalizePath, type Plugin, type Rolldown } from 'vite'
import {
    GENERATED_STATIC_SYNC_TOKEN_FILE,
    LOCAL_MEMEX_GATEWAY_URL,
} from '../../build-config/constants'
import { resolveBuildContext } from '../../build-config/context'
import { clientDir } from '../../build-config/paths'
import { createClientConfig } from '../../build-config/preset'
import {
    createWebDevMiddleware,
    mobilePageHtml,
} from '../../build-config/web/dev-middleware'
import { devHomepage } from '../../build-config/web/dev-homepage'
import { lazyUIPreloadAssets } from '../../build-config/web/lazy-ui-preload-assets'
import { runWebPostBuild } from '../../build-config/web/post-build'

const TARGET_ENTRYPOINTS: Record<string, string> = {
    website: resolve(clientDir, 'touchpoints/web/index.html'),
    marketing: resolve(clientDir, 'touchpoints/web/website/marketing-main.tsx'),
    comparison: resolve(
        clientDir,
        'touchpoints/web/website/comparison-main.tsx',
    ),
    'web-app': resolve(clientDir, 'touchpoints/web/app-main.tsx'),
    'mobile-saved-page': resolve(
        clientDir,
        'touchpoints/web/mobile-saved-page-main.tsx',
    ),
    'mobile-sidebar': resolve(
        clientDir,
        'touchpoints/web/mobile-sidebar-main.tsx',
    ),
    auth: resolve(clientDir, 'touchpoints/web/index.html'),
    landingpage: resolve(clientDir, 'touchpoints/web/landingpage.html'),
}

// Use static edges only. Lazy route modules can share boot dependencies without
// becoming part of the boot bundle themselves.
function staticModules(entries: string[], graph: Rolldown.ChunkingContext) {
    const modules = new Set(entries.map(normalizePath))
    for (const id of modules) {
        for (const dependency of graph.getModuleInfo(id)?.importedIds ?? []) {
            modules.add(dependency)
        }
    }
    return modules
}

/**
 * Partitions a set of modules into `chunkCount` balanced chunks in dependency
 * order so that chunk `i` can only import chunks `< i` (never cyclic). Keeping
 * every strongly connected component intact avoids circular chunk edges without
 * needing Rolldown's `strictExecutionOrder` wrapper overhead.
 */
function partitionModulesAcyclically(
    moduleIds: Set<string>,
    graph: Rolldown.ChunkingContext,
    prefix: string,
    chunkCount: number,
    names: Map<string, string>,
) {
    if (moduleIds.size === 0) {
        return
    }
    let nextIndex = 0
    const indices = new Map<string, number>()
    const lowlinks = new Map<string, number>()
    const stack: string[] = []
    const onStack = new Set<string>()
    const sccs: string[][] = []

    const visit = (id: string) => {
        const index = nextIndex++
        indices.set(id, index)
        lowlinks.set(id, index)
        stack.push(id)
        onStack.add(id)

        for (const dep of graph.getModuleInfo(id)?.importedIds ?? []) {
            if (!moduleIds.has(dep)) {
                continue
            }
            if (!indices.has(dep)) {
                visit(dep)
                lowlinks.set(
                    id,
                    Math.min(lowlinks.get(id)!, lowlinks.get(dep)!),
                )
            } else if (onStack.has(dep)) {
                lowlinks.set(id, Math.min(lowlinks.get(id)!, indices.get(dep)!))
            }
        }

        if (lowlinks.get(id) === indices.get(id)) {
            const component: string[] = []
            while (true) {
                const member = stack.pop()!
                onStack.delete(member)
                component.push(member)
                if (member === id) {
                    break
                }
            }
            // Tarjan emits components bottom-up (dependencies before dependents).
            sccs.push(component)
        }
    }

    for (const id of [...moduleIds].sort()) {
        if (!indices.has(id)) {
            visit(id)
        }
    }

    const sccWeights = sccs.map((component) =>
        component.reduce(
            (sum, id) => sum + (graph.getModuleInfo(id)?.code?.length ?? 1024),
            0,
        ),
    )
    const totalWeight = sccWeights.reduce((sum, weight) => sum + weight, 0)
    const targetChunkWeight = totalWeight / Math.max(1, chunkCount)

    let chunkIndex = 0
    let accumulated = 0
    for (let i = 0; i < sccs.length; i++) {
        const chunkName =
            chunkCount === 1 ? prefix : `${prefix}-${chunkIndex + 1}`
        for (const id of sccs[i]) {
            names.set(id, chunkName)
        }
        accumulated += sccWeights[i]
        if (
            chunkIndex < chunkCount - 1 &&
            accumulated >= targetChunkWeight * (chunkIndex + 1)
        ) {
            chunkIndex++
        }
    }
}

function dashboardChunkNames(target: string, graph: Rolldown.ChunkingContext) {
    const app = TARGET_ENTRYPOINTS['web-app']
    const platformEntry = resolve(
        clientDir,
        'touchpoints/web/web-platform-setup.ts',
    )
    const dashboardEntry = resolve(
        clientDir,
        'src/features/dashboard/ui/index.tsx',
    )
    const renderEntry = resolve(clientDir, 'touchpoints/web/app-render.tsx')
    const boot = staticModules(
        [app, renderEntry, platformEntry, dashboardEntry],
        graph,
    )
    // Keep the entry chunk small so it parses immediately and kicks off boot
    // RPCs and parallel V8 parsing of the preloaded boot chunks.
    const initial =
        target === 'web'
            ? staticModules(
                  [
                      TARGET_ENTRYPOINTS.website,
                      resolve(clientDir, 'touchpoints/web/dashboard-boot.ts'),
                  ],
                  graph,
              )
            : new Set([normalizePath(app)])
    // Public pages can share dependencies with the dashboard without pulling in
    // dashboard-only platform or runtime chunks. Because `publicModules` is
    // closed under static imports, edges only flow from dashboard -> shared -> initial.
    const publicModules = staticModules(
        target === 'web'
            ? [TARGET_ENTRYPOINTS.marketing, TARGET_ENTRYPOINTS.comparison]
            : [],
        graph,
    )
    const sharedBoot = new Set<string>()
    const dashboardOnly = new Set<string>()
    for (const id of boot) {
        if (initial.has(id)) {
            continue
        }
        if (publicModules.has(id)) {
            sharedBoot.add(id)
        } else {
            dashboardOnly.add(id)
        }
    }

    const names = new Map<string, string>()
    if (target === 'web') {
        for (const id of initial) {
            names.set(id, 'website-initial')
        }
        partitionModulesAcyclically(sharedBoot, graph, 'web-shared', 6, names)
        partitionModulesAcyclically(
            dashboardOnly,
            graph,
            'dashboard-runtime',
            2,
            names,
        )
    } else {
        partitionModulesAcyclically(
            dashboardOnly,
            graph,
            'dashboard-runtime',
            8,
            names,
        )
    }
    return names
}

function dashboardChunks(target: string): Plugin {
    return {
        name: 'dashboard-boot-chunks',
        apply: 'build',
        outputOptions(output) {
            // Recompute membership for each output, including watch rebuilds.
            let names: Map<string, string> | undefined
            return {
                ...output,
                codeSplitting: {
                    includeDependenciesRecursively: false,
                    groups: [
                        {
                            name(id, graph) {
                                names ??= dashboardChunkNames(target, graph)
                                return names.get(id)
                            },
                        },
                    ],
                },
            }
        },
    }
}

export default defineConfig(async ({ mode, command }) => {
    const ctx = await resolveBuildContext({
        mode,
        command,
        touchpoint: 'web',
    })
    const { target } = ctx
    const input: Record<string, string> = {}
    if (target && TARGET_ENTRYPOINTS[target]) {
        input[target] = TARGET_ENTRYPOINTS[target]
    } else {
        input['website'] = TARGET_ENTRYPOINTS['website']
    }

    const bundledDev = command === 'serve' && target === 'web'
    const mobilePages = new Map<
        string,
        'mobile-saved-page' | 'mobile-sidebar'
    >()
    if (bundledDev) {
        // Bundled dev serves only declared entries, including the HTML that
        // the dev middleware normally generates on request.
        input.landingpage = TARGET_ENTRYPOINTS.landingpage
        for (const page of ['mobile-saved-page', 'mobile-sidebar'] as const) {
            input[page] = resolve(clientDir, page, 'index.html')
            mobilePages.set(input[page], page)
        }
    }
    const coalesceDashboard =
        ctx.isWebApp &&
        !ctx.isSingleTarget &&
        mode === 'production' &&
        (target === 'web' || target === 'web-app')
    // The production entries are independent builds in the same directory.
    // The saved screen and the mobile sidebar write their own manifests in
    // every deployment, so their pages can be generated next to the
    // self-hosted app's manifest too.
    const seoManifest =
        mode === 'production' &&
        (target === 'mobile-saved-page' ||
            target === 'mobile-sidebar' ||
            (['web', 'web-app', 'marketing', 'comparison'].includes(
                target ?? '',
            ) &&
                process.env.MEMEX_SELF_HOSTED_WEB_BUILD !== 'true'))
            ? `.vite/${target}.json`
            : undefined

    return createClientConfig({
        ctx,
        input,
        entryFileNames: {},
        format: 'es',
        manifest: seoManifest,
        preserveEntrySignatures: coalesceDashboard
            ? 'allow-extension'
            : undefined,
        server: {
            port: 54323,
            host: true,
            cors: true,
            allowedHosts: true,
            proxy: {
                '/api/v1/auth': {
                    target: LOCAL_MEMEX_GATEWAY_URL,
                    changeOrigin: true,
                },
                '/api/v1/functions': {
                    target: LOCAL_MEMEX_GATEWAY_URL,
                    changeOrigin: true,
                },
                '/api/v1/rest': {
                    target: LOCAL_MEMEX_GATEWAY_URL,
                    changeOrigin: true,
                },
                '/api/v1/storage': {
                    target: LOCAL_MEMEX_GATEWAY_URL,
                    changeOrigin: true,
                },
                '/api/v1/realtime': {
                    target: LOCAL_MEMEX_GATEWAY_URL,
                    changeOrigin: true,
                    ws: true,
                },
            },
            watch: {
                ignored: [
                    resolve(clientDir, '../dist/**'),
                    resolve(clientDir, '../build/**'),
                    resolve(clientDir, GENERATED_STATIC_SYNC_TOKEN_FILE),
                ],
            },
        },
        pluginsAfterSsl: [
            ...(coalesceDashboard ? [dashboardChunks(target)] : []),
            ...(mode === 'production' ? [lazyUIPreloadAssets()] : []),
            bundledDev && devHomepage(),
            bundledDev && {
                name: 'bundled-web-dev',
                config() {
                    return {
                        experimental: { bundledDev: true },
                        build: {
                            // Compile dashboard imports at startup instead of on each reload.
                            rolldownOptions: {
                                experimental: { devMode: { lazy: false } },
                            },
                        },
                    }
                },
                resolveId(id) {
                    if (mobilePages.has(id)) return id
                },
                load(id) {
                    const page = mobilePages.get(id)
                    if (page) return mobilePageHtml(page)
                },
                outputOptions(options) {
                    // A previously installed app worker treats /assets/ as immutable.
                    options.entryFileNames = 'assets/[name]-[hash].js'
                },
            },
            {
                name: 'normalize-web-html-output',
                enforce: 'post',
                generateBundle(_options, bundle) {
                    for (const name of ['index.html', 'landingpage.html']) {
                        const sourceName = `touchpoints/web/${name}`
                        const html = bundle[sourceName]
                        if (html?.type === 'asset') {
                            delete bundle[sourceName]
                            this.emitFile({
                                type: 'asset',
                                fileName: name,
                                source: html.source,
                            })
                        }
                    }
                },
            },
            {
                name: 'copy-assets',
                configureServer: createWebDevMiddleware(ctx),
                closeBundle: () => runWebPostBuild(ctx),
            },
        ],
    })
})
