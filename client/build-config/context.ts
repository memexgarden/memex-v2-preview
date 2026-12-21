import { resolve } from 'path'
import { pathToFileURL } from 'url'
import { loadEnv } from 'vite'
import { readReleaseVersionConfig } from '../../scripts/build-tools/release-version.mjs'
import { resolveMemexWebAppOrigin } from '../../scripts/dev/local-web-origin.mjs'
import {
    getExtensionOutDir,
    getSharedPublicFilesSourceDirs,
} from '../touchpoints/extension/scripts/extension-static.mjs'
import { LOCAL_MEMEX_GATEWAY_URL } from './constants'
import {
    HOSTED_MEMEX_PUBLIC_ORIGIN,
    normalizeMemexPublicOrigin,
} from '../../common/src/features/self-hosting/endpoints'
import { clientDir, repoRoot } from './paths'
import { getTouchpointForTarget, type Touchpoint } from './targets.mjs'

// Everything a touchpoint config, the shared preset and the post-build steps
// need to agree on: the BUILD_TARGET, the flags derived from it, the origins
// and the output folders.
export interface BuildContext {
    mode: string
    command: 'build' | 'serve'
    target: string | undefined
    touchpoint: Touchpoint
    env: Record<string, string>
    releaseVersionConfig: Awaited<ReturnType<typeof readReleaseVersionConfig>>
    isExtensionBuild: boolean
    isWebApp: boolean
    isObsidian: boolean
    isSingleTarget: boolean
    isHotUiDevTarget: boolean
    isHotContentScriptShellTarget: boolean
    isSidebarRuntime: boolean
    isViewerContentRuntime: boolean
    isSaveUrlRuntime: boolean
    isExtensionDevWatch: boolean
    isLocalDevRuntime: boolean
    webAppOrigin: string
    obsidianSidebarBaseUrl: string
    sidebarRuntimeBaseUrl: string
    saveUrlRuntimeBaseUrl: string
    publicOrigin: string
    publishableKey: string
    sentryDsn: string
    migrationEnv: Record<string, string>
    highlightAnimatorProxyBaseUrls: string[]
    includeObsidianSourceMap: boolean
    webDistDir: string
    outDir: string
    sharedPublicFilesSourceDirs: string[]
}

export function getWebDistDir() {
    return process.env.MEMEX_WEB_OUT_DIR
        ? resolve(clientDir, process.env.MEMEX_WEB_OUT_DIR)
        : resolve(clientDir, '../dist/client/web')
}

function getOutDir({
    touchpoint,
    webDistDir,
}: {
    touchpoint: Touchpoint
    webDistDir: string
}) {
    switch (touchpoint) {
        case 'in-page-runtimes':
        case 'web':
            return webDistDir
        case 'obsidian':
            return resolve(clientDir, '../dist/client/obsidian')
        case 'extension':
            return process.env.MEMEX_EXTENSION_OUT_DIR
                ? resolve(clientDir, process.env.MEMEX_EXTENSION_OUT_DIR)
                : getExtensionOutDir(clientDir)
    }
}

// A development build talks to the local backend, so it uses the key the
// local gateway accepts, from the credentials the local backend wrote.
async function readLocalBackendPublishableKey() {
    // Imported at runtime by URL: Vite bundles this config as CommonJS, and the
    // module uses ESM imports.
    const {
        localDevelopmentEnvironment,
    }: {
        localDevelopmentEnvironment: () => Promise<Record<string, string>>
    } = await import(
        pathToFileURL(resolve(repoRoot, 'server/launcher/config.mjs')).href
    )
    const missingKeyHelp =
        'A development build needs VITE_MEMEX_PUBLISHABLE_KEY. Start the local backend (`pnpm dev:backend`) so its credentials exist in .cache/native-backend/state, or set VITE_MEMEX_PUBLISHABLE_KEY for the build.'
    let localEnvironment: Awaited<
        ReturnType<typeof localDevelopmentEnvironment>
    >
    try {
        localEnvironment = await localDevelopmentEnvironment()
    } catch (error) {
        const reason = error instanceof Error ? error.message : String(error)
        throw new Error(`${missingKeyHelp} (${reason})`, { cause: error })
    }
    const key = localEnvironment.VITE_MEMEX_PUBLISHABLE_KEY?.trim()
    if (!key) {
        throw new Error(
            `${missingKeyHelp} The local backend credentials in .cache/native-backend/state/credentials.json have no anonKey.`,
        )
    }
    return key
}

export function getRequiredTarget(ctx: BuildContext) {
    if (!ctx.target) {
        throw new Error(`The ${ctx.touchpoint} build needs BUILD_TARGET.`)
    }

    return ctx.target
}

export async function resolveBuildContext({
    mode,
    command,
    touchpoint,
}: {
    mode: string
    command: 'build' | 'serve'
    touchpoint: Touchpoint
}): Promise<BuildContext> {
    const target = process.env.BUILD_TARGET || undefined
    if (target === undefined && touchpoint !== 'extension') {
        throw new Error(`The ${touchpoint} build needs BUILD_TARGET.`)
    }
    const targetTouchpoint = getTouchpointForTarget(target)
    if (targetTouchpoint !== touchpoint) {
        throw new Error(
            `BUILD_TARGET "${target}" is built by touchpoints/${targetTouchpoint}/vite.config.ts, not by the ${touchpoint} config.`,
        )
    }

    const env = loadEnv(mode, clientDir, 'VITE_')
    const releaseVersionConfig = await readReleaseVersionConfig(repoRoot)
    const isWebApp = touchpoint === 'web'
    const isLocalDevRuntime =
        mode === 'development' ||
        command === 'serve' ||
        process.argv.includes('--watch') ||
        process.env.MEMEX_LOCAL_RUNTIME_BUILD === 'true'
    const deploymentOrigin = process.env.MEMEX_PUBLIC_ORIGIN?.trim()
    const publicOrigin = normalizeMemexPublicOrigin(
        deploymentOrigin ||
            process.env.VITE_MEMEX_PUBLIC_ORIGIN?.trim() ||
            env.VITE_MEMEX_PUBLIC_ORIGIN ||
            (mode === 'development'
                ? LOCAL_MEMEX_GATEWAY_URL
                : HOSTED_MEMEX_PUBLIC_ORIGIN),
    )
    const webAppOrigin = isLocalDevRuntime
        ? resolveMemexWebAppOrigin({
              ...env,
              ...process.env,
          })
        : publicOrigin
    const obsidianSidebarBaseUrl =
        deploymentOrigin || env.VITE_OBSIDIAN_SIDEBAR_BASE_URL || webAppOrigin

    const sidebarRuntimeBaseUrl =
        deploymentOrigin ||
        env.VITE_SIDEBAR_RUNTIME_BASE_URL ||
        (mode === 'development' ? 'http://localhost:54323' : publicOrigin)
    const saveUrlRuntimeBaseUrl =
        deploymentOrigin ||
        env.VITE_SAVE_URL_RUNTIME_BASE_URL ||
        sidebarRuntimeBaseUrl
    const publishableKey =
        process.env.VITE_MEMEX_PUBLISHABLE_KEY?.trim() ||
        env.VITE_MEMEX_PUBLISHABLE_KEY ||
        (mode === 'development' ? await readLocalBackendPublishableKey() : '')
    const sentryDsn =
        process.env.VITE_SENTRY_DSN?.trim() || env.VITE_SENTRY_DSN || ''
    const migrationEnv = Object.fromEntries(
        [
            'VITE_V1_FIREBASE_API_KEY',
            'VITE_V1_FIREBASE_AUTH_DOMAIN',
            'VITE_V1_FIREBASE_PROJECT_ID',
            'VITE_MIGRATION_SUPPORT_URL',
        ].map((key) => [key, process.env[key]?.trim() || env[key] || '']),
    )
    const highlightAnimatorProxyBaseUrls = Array.from(
        new Set(
            [LOCAL_MEMEX_GATEWAY_URL]
                .filter(Boolean)
                .map((url) => url.replace(/\/$/, '')),
        ),
    )

    const webDistDir = getWebDistDir()

    return {
        mode,
        command,
        target,
        touchpoint,
        env,
        releaseVersionConfig,
        isExtensionBuild: touchpoint === 'extension',
        isWebApp,
        isObsidian: touchpoint === 'obsidian',
        isSingleTarget: !!target && !isWebApp,
        isHotUiDevTarget: target === 'content-script-ui-dev',
        isHotContentScriptShellTarget: target === 'content-script-dev-shell',
        isSidebarRuntime: target === 'sidebar-runtime',
        isViewerContentRuntime: target === 'viewer-content-runtime',
        isSaveUrlRuntime: target === 'save-url-runtime',
        isExtensionDevWatch: process.env.MEMEX_EXTENSION_DEV_WATCH === 'true',
        isLocalDevRuntime,
        webAppOrigin,
        obsidianSidebarBaseUrl,
        sidebarRuntimeBaseUrl,
        saveUrlRuntimeBaseUrl,
        publicOrigin,
        publishableKey,
        sentryDsn,
        migrationEnv,
        highlightAnimatorProxyBaseUrls,
        includeObsidianSourceMap:
            process.env.OBSIDIAN_INCLUDE_SOURCEMAP === 'true',
        webDistDir,
        outDir: getOutDir({ touchpoint, webDistDir }),
        sharedPublicFilesSourceDirs: getSharedPublicFilesSourceDirs(clientDir),
    }
}
