import type { LoggerServiceInterface } from '../../../common/src/features/core/services/types'
import { spawn } from 'child_process'
import { readFile } from 'fs/promises'
import { resolve } from 'path'
import { getViteConfigArgs } from '../targets.mjs'
import {
    SAVE_URL_RUNTIME_BUNDLE_FILE_NAME,
    VIEWER_CONTENT_RUNTIME_BUNDLE_FILE_NAME,
} from '../constants'
import type { BuildContext } from '../context'
import { isMissingFileError } from '../fs-errors'
import { clientDir } from '../paths'
import {
    type SidebarRuntimeStagesManifest,
    serveJavaScriptContent,
} from '../plugins/runtime-bundles'
import type { DevRequest, DevRoute } from './dev-route'

const NO_CACHE = 'max-age=0, no-cache, no-store, must-revalidate'
const IMMUTABLE = 'public, max-age=31536000, immutable'

export function createRuntimeBundleRoutes(
    ctx: BuildContext,
    logger: LoggerServiceInterface,
): DevRoute[] {
    const { mode, command, webDistDir } = ctx

    const pendingBuilds = new Map<string, Promise<void>>()
    let lastBuild = Promise.resolve()

    const readRuntimeBundleFromDist = async ({
        runtimeTarget,
        bundlePath,
    }: {
        runtimeTarget: string
        bundlePath: string
    }) => {
        try {
            return await readFile(bundlePath)
        } catch (error) {
            if (!isMissingFileError(error) || command !== 'serve') {
                throw error
            }

            let build = pendingBuilds.get(runtimeTarget)
            if (!build) {
                logger.warn(
                    'Runtime bundle missing from dist. Building it before serving.',
                    { runtimeTarget },
                )
                build = lastBuild
                    .then(
                        () =>
                            new Promise<void>((resolveBuild, rejectBuild) => {
                                const child = spawn(
                                    process.execPath,
                                    [
                                        resolve(
                                            clientDir,
                                            '../node_modules/vite/bin/vite.js',
                                        ),
                                        'build',
                                        '--mode',
                                        mode,
                                        ...getViteConfigArgs(runtimeTarget),
                                    ],
                                    {
                                        cwd: clientDir,
                                        env: {
                                            ...process.env,
                                            BUILD_TARGET: runtimeTarget,
                                            MEMEX_LOCAL_RUNTIME_BUILD: 'true',
                                            NO_CLEAN: 'true',
                                        },
                                        stdio: 'inherit',
                                    },
                                )
                                child.once('error', rejectBuild)
                                child.once('close', (code, signal) => {
                                    if (code === 0) resolveBuild()
                                    else {
                                        rejectBuild(
                                            new Error(
                                                `${runtimeTarget} build failed with ${signal || `exit code ${code}`}`,
                                            ),
                                        )
                                    }
                                })
                            }),
                    )
                    .finally(() => pendingBuilds.delete(runtimeTarget))
                pendingBuilds.set(runtimeTarget, build)
                // Runtime builds write to the same web output directory.
                lastBuild = build.then(
                    () => undefined,
                    () => undefined,
                )
            }
            await build
            return readFile(bundlePath)
        }
    }

    const saveUrlRuntimeManifestRoute: DevRoute = {
        matches: ({ pathname }) =>
            pathname === '/save-url-runtime/manifest.json',
        handle: async ({ req, res }) => {
            try {
                const content = await readRuntimeBundleFromDist({
                    runtimeTarget: 'save-url-runtime',
                    bundlePath: resolve(
                        webDistDir,
                        'save-url-runtime/manifest.json',
                    ),
                })
                const manifest = JSON.parse(content.toString('utf8')) as {
                    scriptUrl: string
                }
                const host = req.headers.host || 'localhost:3002'
                const protocol = req.headers['x-forwarded-proto'] || 'http'
                manifest.scriptUrl = `${protocol}://${host}${new URL(manifest.scriptUrl).pathname}`
                res.setHeader('Content-Type', 'application/json')
                res.setHeader('Cache-Control', NO_CACHE)
                res.end(`${JSON.stringify(manifest, null, 4)}\n`)
                return 'done'
            } catch (error) {
                logger.error('Error serving runtime manifest from dist', {
                    runtime: 'save-url-runtime',
                    error,
                })
                throw error
            }
        },
    }

    const saveUrlRuntimeScriptRoute: DevRoute = {
        matches: ({ pathname }) =>
            pathname === '/save-url-runtime.js' ||
            /^\/save-url-runtime\/[^/]+\.js$/.test(pathname),
        handle: async ({ req, res, pathname }) => {
            try {
                const isVersioned = pathname !== '/save-url-runtime.js'
                const content = isVersioned
                    ? await readFile(
                          resolve(webDistDir, pathname.slice(1)),
                      ).catch((error: unknown) => {
                          if (isMissingFileError(error)) return null
                          throw error
                      })
                    : await readRuntimeBundleFromDist({
                          runtimeTarget: 'save-url-runtime',
                          bundlePath: resolve(
                              webDistDir,
                              SAVE_URL_RUNTIME_BUNDLE_FILE_NAME,
                          ),
                      })
                if (content === null) return 'next'
                serveJavaScriptContent(req, res, content, {
                    'Cache-Control': isVersioned ? IMMUTABLE : NO_CACHE,
                })
                return 'done'
            } catch (error) {
                logger.error('Error serving runtime script from dist', {
                    runtime: 'save-url-runtime',
                    error,
                })
                throw error
            }
        },
    }

    const viewerContentRuntimeRoute: DevRoute = {
        matches: ({ pathname }: DevRequest) =>
            pathname === '/viewer-content-runtime.js',
        handle: async ({ req, res }) => {
            try {
                const bundlePath = resolve(
                    webDistDir,
                    VIEWER_CONTENT_RUNTIME_BUNDLE_FILE_NAME,
                )
                const content = await readFile(bundlePath)
                serveJavaScriptContent(req, res, content, {
                    'Cache-Control': NO_CACHE,
                })
                return 'done'
            } catch (e) {
                logger.error('Error serving viewer content runtime from dist', {
                    runtime: 'viewer-content-runtime',
                    error: e,
                })
                return 'next'
            }
        },
    }

    // The sidebar runtime post-build publishes versioned stages, chunks and
    // a manifest; the dev server serves them from the request's origin.
    const sidebarRuntimeDir = resolve(webDistDir, 'sidebar-runtime')
    const sidebarRuntimeManifestRoute: DevRoute = {
        matches: ({ pathname }) =>
            pathname === '/sidebar-runtime/manifest.json',
        handle: async ({ req, res }) => {
            try {
                const manifestContent = await readRuntimeBundleFromDist({
                    runtimeTarget: 'sidebar-runtime',
                    bundlePath: resolve(sidebarRuntimeDir, 'manifest.json'),
                })
                const manifest = JSON.parse(
                    manifestContent.toString('utf8'),
                ) as {
                    stages: SidebarRuntimeStagesManifest
                }
                const host = req.headers.host || 'localhost:3002'
                const protocol = req.headers['x-forwarded-proto'] || 'http'
                const origin = `${protocol}://${host}`
                const toRequestOrigin = <Stage extends { scriptUrl: string }>(
                    stage: Stage,
                ): Stage => ({
                    ...stage,
                    scriptUrl: `${origin}${new URL(stage.scriptUrl).pathname}`,
                })
                const { core, drawer } = manifest.stages
                const body = {
                    ...manifest,
                    stages: {
                        core: toRequestOrigin(core),
                        drawer: {
                            ...toRequestOrigin(drawer),
                            chunks: Object.fromEntries(
                                Object.entries(drawer.chunks).map(
                                    ([chunkId, chunk]) => [
                                        chunkId,
                                        toRequestOrigin(chunk),
                                    ],
                                ),
                            ),
                        },
                    },
                }
                res.setHeader('Content-Type', 'application/json')
                res.setHeader('Cache-Control', NO_CACHE)
                res.end(`${JSON.stringify(body, null, 4)}\n`)
                return 'done'
            } catch (e) {
                logger.error(
                    'Error serving sidebar runtime manifest from dist',
                    { runtime: 'sidebar-runtime', error: e },
                )
                return 'next'
            }
        },
    }
    const sidebarRuntimeScriptRoute: DevRoute = {
        matches: ({ pathname }) =>
            /^\/sidebar-runtime\/(?:chunks\/)?[^/]+\.js$/.test(pathname),
        handle: async ({ req, res, pathname }) => {
            try {
                const content = await readFile(
                    resolve(
                        sidebarRuntimeDir,
                        pathname.slice('/sidebar-runtime/'.length),
                    ),
                )
                serveJavaScriptContent(req, res, content, {
                    'Cache-Control': IMMUTABLE,
                })
                return 'done'
            } catch (e) {
                logger.error('Error serving sidebar runtime script from dist', {
                    runtime: 'sidebar-runtime',
                    error: e,
                })
                return 'next'
            }
        },
    }

    return [
        sidebarRuntimeManifestRoute,
        sidebarRuntimeScriptRoute,
        viewerContentRuntimeRoute,
        saveUrlRuntimeManifestRoute,
        saveUrlRuntimeScriptRoute,
    ]
}
