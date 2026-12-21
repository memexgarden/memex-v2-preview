import { resolve } from 'path'
import { defineConfig, type Plugin } from 'vite'
import {
    SAVE_URL_RUNTIME_BUNDLE_FILE_NAME,
    VIEWER_CONTENT_RUNTIME_BUNDLE_FILE_NAME,
} from '../../build-config/constants'
import {
    getRequiredTarget,
    resolveBuildContext,
} from '../../build-config/context'
import { createMobileSidebarInlineIconsPlugin } from '../../build-config/in-page-runtimes/inline-icons-plugin'
import { createMobileChunkLoaderPlugin } from '../../build-config/in-page-runtimes/mobile-chunk-loader-plugin'
import {
    getSidebarRuntimeStagingDir,
    runInPageRuntimePostBuild,
} from '../../build-config/in-page-runtimes/post-build'
import {
    SIDEBAR_RUNTIME_CORE_ENTRY_MAIN_EXPORT,
    SIDEBAR_RUNTIME_DRAWER_CHUNK_DIR,
    SIDEBAR_RUNTIME_DRAWER_CHUNK_NAME,
    SIDEBAR_RUNTIME_STAGE_BUNDLE_FILE_NAMES,
} from '../../build-config/in-page-runtimes/sidebar-runtime-stages'
import { clientDir } from '../../build-config/paths'
import { getSharedIconRegistryAssetPaths } from '../../build-config/plugins/shared-public-files'
import { createClientConfig } from '../../build-config/preset'

// The mobile app injects the sidebar runtime in two stages: a small core
// first, and the drawer when the core loads it. Both come from one build: the
// core is the entry and imports the drawer lazily, so the drawer's chunks use
// the modules the core holds instead of bundling their own copies.
const SIDEBAR_RUNTIME_CORE_ENTRYPOINT = resolve(
    clientDir,
    'touchpoints/in-page-runtimes/sidebar-runtime/core.tsx',
)
const SIDEBAR_RUNTIME_DRAWER_MODULE = resolve(
    clientDir,
    'touchpoints/in-page-runtimes/sidebar-runtime/drawer.tsx',
)

const TARGET_ENTRYPOINTS: Record<string, string> = {
    'viewer-content-runtime': resolve(
        clientDir,
        'touchpoints/in-page-runtimes/viewer-content-runtime/index.ts',
    ),
    'save-url-runtime': resolve(
        clientDir,
        'touchpoints/in-page-runtimes/mobile-save-url-runtime/index.ts',
    ),
}

/**
 * Collects the modules the drawer reaches through static imports and the core
 * entry does not. The build groups them into a few chunks the core loads with
 * the drawer; without the group Rolldown splits them into one small chunk per
 * set of importers, well over a hundred files.
 */
function createDrawerModulesPlugin(params: {
    coreModuleIds: Set<string>
    drawerOnlyModuleIds: Set<string>
}): Plugin {
    const { coreModuleIds, drawerOnlyModuleIds } = params
    return {
        name: 'memex-drawer-modules',
        apply: 'build',
        buildEnd() {
            const collectStaticClosure = (rootIds: string[]) => {
                const closure = new Set<string>()
                const pending = [...rootIds]
                while (pending.length > 0) {
                    const id = pending.pop()!
                    const info = this.getModuleInfo(id)
                    if (!info || info.isExternal || closure.has(id)) {
                        continue
                    }
                    closure.add(id)
                    pending.push(...info.importedIds)
                }
                return closure
            }
            coreModuleIds.clear()
            for (const id of collectStaticClosure(
                Array.from(this.getModuleIds()).filter(
                    (id) => this.getModuleInfo(id)?.isEntry,
                ),
            )) {
                coreModuleIds.add(id)
            }
            if (!this.getModuleInfo(SIDEBAR_RUNTIME_DRAWER_MODULE)) {
                this.error(
                    `The sidebar runtime build does not reach ${SIDEBAR_RUNTIME_DRAWER_MODULE}`,
                )
            }
            drawerOnlyModuleIds.clear()
            for (const id of collectStaticClosure([
                SIDEBAR_RUNTIME_DRAWER_MODULE,
            ])) {
                if (!coreModuleIds.has(id)) {
                    drawerOnlyModuleIds.add(id)
                }
            }
        },
    }
}

// A watch build waits until files stop changing for this long before it
// rebuilds, so a burst of saves builds once instead of once per file.
const WATCH_BUILD_DELAY_ENV_VAR = 'MEMEX_IN_PAGE_RUNTIME_WATCH_BUILD_DELAY_MS'
const DEFAULT_WATCH_BUILD_DELAY_MS = 1000

function getWatchBuildDelayMs() {
    const value = process.env[WATCH_BUILD_DELAY_ENV_VAR]
    if (!value) {
        return DEFAULT_WATCH_BUILD_DELAY_MS
    }
    const delayMs = Number(value)
    if (!Number.isInteger(delayMs) || delayMs < 0) {
        throw new Error(
            `${WATCH_BUILD_DELAY_ENV_VAR} must be a whole number of milliseconds, got "${value}"`,
        )
    }
    return delayMs
}

/**
 * Applies to each `--watch` build of this config. The sidebar watch build
 * produces both core and drawer. Watch builds skip gzip size reporting.
 */
function createWatchBuildOptionsPlugin(): Plugin {
    return {
        name: 'memex-in-page-runtime-watch-build-options',
        apply: 'build',
        config(userConfig) {
            if (!userConfig.build?.watch) {
                return
            }
            return {
                build: {
                    watch: { buildDelay: getWatchBuildDelayMs() },
                    reportCompressedSize: false,
                },
            }
        },
    }
}

// The runtimes are written into the web dist (`MEMEX_WEB_OUT_DIR` moves both).
export default defineConfig(async ({ mode, command }) => {
    const ctx = await resolveBuildContext({
        mode,
        command,
        touchpoint: 'in-page-runtimes',
    })
    const target = getRequiredTarget(ctx)
    const sharedIconRegistryAssetPaths =
        await getSharedIconRegistryAssetPaths(clientDir)
    const isSidebarRuntime = ctx.isSidebarRuntime
    const coreModuleIds = new Set<string>()
    const drawerOnlyModuleIds = new Set<string>()

    const config = createClientConfig({
        ctx,
        input: {
            [target]: isSidebarRuntime
                ? SIDEBAR_RUNTIME_CORE_ENTRYPOINT
                : TARGET_ENTRYPOINTS[target],
        },
        entryFileNames: {
            'sidebar-runtime': SIDEBAR_RUNTIME_STAGE_BUNDLE_FILE_NAMES.core,
            'viewer-content-runtime': VIEWER_CONTENT_RUNTIME_BUNDLE_FILE_NAME,
            'save-url-runtime': SAVE_URL_RUNTIME_BUNDLE_FILE_NAME,
        },
        // The sidebar runtime splits into CommonJS chunks that run in one
        // chunk registry (`mobile-chunk-loader-plugin`).
        format: isSidebarRuntime ? 'cjs' : 'iife',
        pluginsBeforeReact: [
            createMobileSidebarInlineIconsPlugin({
                isSidebarRuntime: ctx.isSidebarRuntime,
                sharedPublicFilesSourceDirs: ctx.sharedPublicFilesSourceDirs,
                sharedIconRegistryAssetPaths,
            }),
        ],
        pluginsAfterSsl: [
            createWatchBuildOptionsPlugin(),
            ...(isSidebarRuntime
                ? [
                      createMobileChunkLoaderPlugin({
                          sharedModuleIds: [],
                          entryMainExport:
                              SIDEBAR_RUNTIME_CORE_ENTRY_MAIN_EXPORT,
                          namedChunks: {
                              [SIDEBAR_RUNTIME_DRAWER_CHUNK_NAME]:
                                  SIDEBAR_RUNTIME_DRAWER_MODULE,
                          },
                      }),
                      createDrawerModulesPlugin({
                          coreModuleIds,
                          drawerOnlyModuleIds,
                      }),
                  ]
                : []),
            {
                name: 'copy-assets',
                closeBundle(this: { meta: { watchMode: boolean } }) {
                    return runInPageRuntimePostBuild(ctx, {
                        isWatchBuild: this.meta.watchMode,
                    })
                },
            },
        ],
    })

    if (isSidebarRuntime) {
        const output = config.build?.rollupOptions?.output
        if (!config.build || !output || Array.isArray(output)) {
            throw new Error('Sidebar runtime build has no single output')
        }
        // The build writes into a staging folder; the post-build step
        // publishes the versioned stages.
        config.build.outDir = getSidebarRuntimeStagingDir(ctx)
        config.build.emptyOutDir = true
        config.build.modulePreload = false
        // The core's modules go into one chunk the core script holds, the
        // drawer's own static modules into a vendor and an app chunk, and lazy
        // features keep Rolldown's automatic chunks. A group also takes the
        // dependencies of what it captures, so the core group goes first:
        // otherwise the drawer groups take the core modules they import.
        const isDrawerOnlyModule = (id: string) => drawerOnlyModuleIds.has(id)
        output.codeSplitting = {
            groups: [
                {
                    name: 'core',
                    test: (id) => coreModuleIds.has(id),
                    priority: 3,
                },
                {
                    name: 'drawer-vendor',
                    test: (id) =>
                        isDrawerOnlyModule(id) && id.includes('/node_modules/'),
                    priority: 2,
                },
                {
                    name: 'drawer-app',
                    test: isDrawerOnlyModule,
                    priority: 1,
                },
            ],
        }
        output.chunkFileNames = `${SIDEBAR_RUNTIME_DRAWER_CHUNK_DIR}/[name]-[hash].js`
    }

    // The sidebar runtime forwards its errors to the app, so its build drops
    // the Sentry defaults (see `setup/database-client.ts`).
    config.define = {
        ...config.define,
        'import.meta.env.VITE_IS_SIDEBAR_RUNTIME': ctx.isSidebarRuntime,
    }
    return config
})
