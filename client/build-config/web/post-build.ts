import {
    copyFile,
    mkdir,
    readFile,
    readdir,
    stat,
    writeFile,
} from 'fs/promises'
import { resolve } from 'path'
import { HOSTED_MEMEX_PUBLIC_ORIGIN } from '../../../common/src/features/self-hosting/endpoints'
import { createWebsiteVersionPayload } from '../../../scripts/build-tools/release-version.mjs'
import type { BuildContext } from '../context'
import { isMissingFileError } from '../fs-errors'
import { clientDir } from '../paths'
import { buildMobileContentScriptBridgeHtml } from './mobile-content-script-bridge'

async function copyDirectoryContentsIfPresent(srcDir: string, destDir: string) {
    try {
        await stat(srcDir)
        await mkdir(destDir, { recursive: true })
        const entries = await readdir(srcDir, { withFileTypes: true })

        for (const entry of entries) {
            if (entry.name.startsWith('.')) {
                continue
            }

            const sourcePath = resolve(srcDir, entry.name)
            const destinationPath = resolve(destDir, entry.name)

            if (entry.isDirectory()) {
                await copyDirectoryContentsIfPresent(
                    sourcePath,
                    destinationPath,
                )
                continue
            }

            if (entry.isFile()) {
                await copyFile(sourcePath, destinationPath)
            }
        }
    } catch (error) {
        if (!isMissingFileError(error)) {
            throw error
        }
    }
}

// Deploy-time cache and indexing policy.
const HEADERS_CONTENT = [
    '/assets/*',
    '  Cache-Control: public, max-age=31536000, immutable',
    '/.well-known/mcp.json',
    '  Access-Control-Allow-Origin: *',
    '  Cache-Control: public, max-age=300',
    '/.well-known/mcp/server-card.json',
    '  Access-Control-Allow-Origin: *',
    '  Cache-Control: public, max-age=300',
    '/public/files/*',
    '  Access-Control-Allow-Origin: *',
    '/mobile-content-script-bridge',
    '  Cache-Control: max-age=0, no-cache, no-store, must-revalidate',
    '/mobile-content-script-bridge/index.html',
    '  Cache-Control: max-age=0, no-cache, no-store, must-revalidate',
    '/app-shell/manifest.json',
    '  Cache-Control: max-age=0, no-cache, no-store, must-revalidate',
    '/app-shell-service-worker.js',
    '  Cache-Control: max-age=0, no-cache, no-store, must-revalidate',
    '/sidebar-runtime/manifest.json',
    '  Cache-Control: max-age=0, no-cache, no-store, must-revalidate',
    '/sidebar-runtime/*.js',
    '  Cache-Control: public, max-age=31536000, immutable',
    '/sidebar-runtime/chunks/*.js',
    '  Cache-Control: public, max-age=31536000, immutable',
    '/viewer-content-runtime.js',
    '  Cache-Control: max-age=0, no-cache, no-store, must-revalidate',
    '/save-url-runtime/manifest.json',
    '  Cache-Control: max-age=0, no-cache, no-store, must-revalidate',
    '/save-url-runtime/*.js',
    '  Cache-Control: public, max-age=31536000, immutable',
    '/dashboard',
    '  X-Robots-Tag: noindex, nofollow',
    '/dashboard/*',
    '  X-Robots-Tag: noindex, nofollow',
    '/auth',
    '  X-Robots-Tag: noindex, nofollow',
    '/auth/*',
    '  X-Robots-Tag: noindex, nofollow',
    '/login',
    '  X-Robots-Tag: noindex, nofollow',
    '/login/*',
    '  X-Robots-Tag: noindex, nofollow',
    '/iospreview',
    '  X-Robots-Tag: noindex, nofollow',
    '/iospreview/*',
    '  X-Robots-Tag: noindex, nofollow',
    '/upgradeSuccessful',
    '  X-Robots-Tag: noindex, nofollow',
    '/upgradeSuccessful/*',
    '  X-Robots-Tag: noindex, nofollow',
].join('\n')

export async function runWebPostBuild(ctx: BuildContext) {
    const { outDir, releaseVersionConfig, sharedPublicFilesSourceDirs } = ctx
    await mkdir(outDir, { recursive: true })

    if (
        ctx.target === 'web' &&
        ctx.mode === 'production' &&
        !ctx.isLocalDevRuntime &&
        !process.env.MEMEX_VITE_WATCH_BUILD_LOCK_SCOPE &&
        process.env.MEMEX_SELF_HOSTED_WEB_BUILD !== 'true' &&
        ctx.publicOrigin === HOSTED_MEMEX_PUBLIC_ORIGIN &&
        ctx.publishableKey.trim() !== ''
    ) {
        // The hosted bundle has its public config compiled in. Update the
        // template before SEO generates and versions the release shells.
        const indexPath = resolve(outDir, 'index.html')
        const html = await readFile(indexPath, 'utf8')
        await writeFile(
            indexPath,
            html.replace(
                /^[ \t]*<script src="\/runtime-config\.js"><\/script>\r?\n/m,
                '',
            ),
        )
    }

    const publicFilesOutDir = resolve(outDir, 'public/files')

    await copyFile(
        resolve(
            clientDir,
            'touchpoints/web/mobile-dashboard-offline-service-worker.js',
        ),
        resolve(outDir, 'mobile-dashboard-offline-service-worker.js'),
    )
    const mobileOfflineRuntime = await Promise.all(
        [
            'mobile-offline-cache-storage.js',
            'mobile-offline-asset-service.js',
            'mobile-offline-background.js',
            'mobile-dashboard-offline-runtime.js',
        ].map((file) =>
            readFile(resolve(clientDir, 'touchpoints/web', file), 'utf8'),
        ),
    )
    await writeFile(
        resolve(outDir, 'mobile-dashboard-offline-runtime.js'),
        mobileOfflineRuntime.join('\n'),
    )
    await copyFile(
        resolve(clientDir, 'touchpoints/web/app-shell-service-worker.js'),
        resolve(outDir, 'app-shell-service-worker.js'),
    )

    for (const sourceDir of sharedPublicFilesSourceDirs) {
        await copyDirectoryContentsIfPresent(sourceDir, publicFilesOutDir)
    }

    await writeFile(
        resolve(outDir, 'version.json'),
        `${JSON.stringify(
            createWebsiteVersionPayload(releaseVersionConfig),
            null,
            4,
        )}\n`,
    )
    // Add _headers file for deploy-time cache and indexing policy. The web
    // targets build at the same time as the in-page runtimes, which read and
    // extend this file: it is only rewritten when its content differs.
    const headersPath = resolve(outDir, '_headers')
    const existingHeaders = await readFile(headersPath, 'utf8').catch(
        (error: unknown) => {
            if (isMissingFileError(error)) return null
            throw error
        },
    )
    if (existingHeaders !== HEADERS_CONTENT) {
        await writeFile(headersPath, HEADERS_CONTENT)
    }
    await mkdir(resolve(outDir, 'mobile-content-script-bridge'), {
        recursive: true,
    })
    await writeFile(
        resolve(outDir, 'mobile-content-script-bridge', 'index.html'),
        buildMobileContentScriptBridgeHtml(),
    )
}
