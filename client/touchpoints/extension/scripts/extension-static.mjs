import {
    copyFile,
    mkdir,
    mkdtemp,
    readdir,
    readFile,
    rename,
    rm,
    rmdir,
    stat,
    writeFile,
} from 'fs/promises'
import process from 'node:process'
import { basename, resolve } from 'path'
import {
    applyReleaseVersionToExtensionManifest,
    readReleaseVersionConfig,
} from '../../../../scripts/build-tools/release-version.mjs'

const ALLOWED_REMOTE_IMAGE_HOST_PATTERNS_PATH =
    'src/features/image-support/allowed-remote-image-host-patterns.json'
const CONTENT_SCRIPT_HOT_UI_BUNDLE_FILE = 'content-script-ui.dev.js'
const CONTENT_SCRIPT_HOT_UI_STYLE_FILE = 'content-script-ui-dev.css'
const CONTENT_SCRIPT_HOT_UI_VERSION_FILE = 'content-script-ui.dev.version.json'
const CONTENT_SCRIPT_HOT_UI_OUTPUT_FILES = [
    CONTENT_SCRIPT_HOT_UI_BUNDLE_FILE,
    CONTENT_SCRIPT_HOT_UI_STYLE_FILE,
    CONTENT_SCRIPT_HOT_UI_VERSION_FILE,
]

export const EXTENSION_ASSET_DIRS = ['fonts', 'icons']
export const EXTENSION_BUNDLED_FONTS_DIR = 'public/files/fonts/bundled'
const SHARED_PUBLIC_FILES_SOURCE_DIRS = ['src/files', '../public/files']
const EXTENSION_STATIC_ENTRY_FILES = ['options.html']
const OPTIONAL_EXTENSION_STATIC_ENTRY_FILES = ['offscreen-latex.html']
const OBSOLETE_EXTENSION_ENTRY_FILES = [
    'offscreen-auth.html',
    'offscreen-auth.js',
]
const STATIC_SYNC_TOKEN_FILE =
    'touchpoints/extension/generated-static-sync-token.ts'
const syncLockRetryDelayMs = 100

function dedupeStrings(values) {
    return Array.from(new Set(values))
}

async function wait(ms) {
    await new Promise((resolveWait) => {
        setTimeout(resolveWait, ms)
    })
}

function isProcessRunning(pid) {
    try {
        process.kill(pid, 0)
        return true
    } catch (error) {
        return error?.code === 'EPERM'
    }
}

async function removeEmptySyncLock(lockDir) {
    try {
        await rmdir(lockDir)
    } catch (error) {
        if (error?.code !== 'ENOENT' && error?.code !== 'ENOTEMPTY') {
            throw error
        }
    }
}

async function removeStaleSyncLock(lockDir) {
    const owners = await readdir(lockDir).catch((error) => {
        if (error?.code === 'ENOENT') {
            return []
        }
        throw error
    })
    for (const owner of owners) {
        let pid = Number(/^owner-(\d+)-/.exec(owner)?.[1])
        if (owner === 'owner.json') {
            try {
                pid = JSON.parse(
                    await readFile(resolve(lockDir, owner), 'utf8'),
                )?.pid
            } catch (error) {
                if (
                    !(error instanceof SyntaxError) &&
                    error?.code !== 'ENOENT'
                ) {
                    throw error
                }
            }
        } else if (!Number.isInteger(pid)) {
            return
        }
        if (Number.isInteger(pid) && pid > 0 && isProcessRunning(pid)) {
            return
        }
        // Each acquisition uses its own name. Removing a stale owner cannot
        // remove a new owner that acquired the lock in the meantime.
        await rm(resolve(lockDir, owner), { force: true })
    }
    await removeEmptySyncLock(lockDir)
}

export async function acquireExtensionStaticSyncLock(appDir) {
    const lockRoot = resolve(appDir, '../build/client/extension')
    const lockDir = resolve(lockRoot, 'static-sync.lock')

    await mkdir(lockRoot, { recursive: true })
    const candidateDir = await mkdtemp(resolve(lockRoot, 'static-sync-owner-'))
    const owner = `owner-${process.pid}-${basename(candidateDir)}`
    try {
        await writeFile(resolve(candidateDir, owner), '')
        while (true) {
            try {
                // Publish the owner and the lock together. A rename cannot
                // replace a directory that still contains its owner file.
                await rename(candidateDir, lockDir)
                return async () => {
                    await rm(resolve(lockDir, owner))
                    await removeEmptySyncLock(lockDir)
                }
            } catch (error) {
                if (error?.code !== 'EEXIST' && error?.code !== 'ENOTEMPTY') {
                    throw error
                }
                await removeStaleSyncLock(lockDir)
                await wait(syncLockRetryDelayMs)
            }
        }
    } finally {
        await rm(candidateDir, { recursive: true, force: true })
    }
}

function getRemoteImageCspOrigins(hostPatterns) {
    return hostPatterns.map((pattern) => pattern.replace(/\/\*$/, ''))
}

async function copyDirectoryIfPresent(srcDir, destDir) {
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
                await copyDirectoryIfPresent(sourcePath, destinationPath)
                continue
            }

            if (entry.isFile()) {
                await copyFile(sourcePath, destinationPath)
            }
        }
    } catch (error) {
        if (error?.code !== 'ENOENT') {
            throw error
        }
    }
}

async function removeSharedAssetCopiesFromExtensionRoot({
    sourceDir,
    assetDir,
    extensionOutDir,
}) {
    try {
        const entries = await readdir(resolve(sourceDir, assetDir), {
            withFileTypes: true,
        })

        await Promise.all(
            entries
                .filter(
                    (entry) => entry.isFile() && !entry.name.startsWith('.'),
                )
                .map((entry) =>
                    rm(resolve(extensionOutDir, entry.name), { force: true }),
                ),
        )
    } catch (error) {
        if (error?.code !== 'ENOENT') {
            throw error
        }
    }
}

function addDevHotUiResources(manifest) {
    const webAccessibleResources = Array.isArray(
        manifest.web_accessible_resources,
    )
        ? manifest.web_accessible_resources
        : []
    const hasHotUiResources = webAccessibleResources.some(
        (entry) =>
            Array.isArray(entry?.resources) &&
            entry.resources.includes(CONTENT_SCRIPT_HOT_UI_BUNDLE_FILE),
    )

    if (!hasHotUiResources) {
        webAccessibleResources.push({
            resources: [
                CONTENT_SCRIPT_HOT_UI_BUNDLE_FILE,
                CONTENT_SCRIPT_HOT_UI_STYLE_FILE,
                CONTENT_SCRIPT_HOT_UI_VERSION_FILE,
            ],
            matches: ['<all_urls>'],
        })
    }
    manifest.web_accessible_resources = webAccessibleResources
}

function getManifestContentWithDevHotUiResources(manifestContent) {
    const manifest = JSON.parse(manifestContent)
    addDevHotUiResources(manifest)
    return JSON.stringify(manifest, null, 4)
}

function getDevManifestContent(manifestContent) {
    const manifest = JSON.parse(manifestContent)
    const csp = manifest.content_security_policy?.extension_pages

    if (typeof csp === 'string') {
        manifest.content_security_policy.extension_pages = csp
            .replace(
                'connect-src ',
                'connect-src http://localhost:* https://localhost:* http://127.0.0.1:* https://127.0.0.1:* ws://localhost:* wss://localhost:* ws://127.0.0.1:* wss://127.0.0.1:* ',
            )
            .replace(
                'frame-src ',
                'frame-src http://localhost:* https://localhost:* http://127.0.0.1:* https://127.0.0.1:* ',
            )
    }

    const permissions = Array.isArray(manifest.permissions)
        ? manifest.permissions
        : []
    if (!permissions.includes('scripting')) {
        permissions.push('scripting')
    }
    manifest.permissions = permissions

    const hostPermissions = Array.isArray(manifest.host_permissions)
        ? manifest.host_permissions
        : []
    if (!hostPermissions.includes('<all_urls>')) {
        hostPermissions.push('<all_urls>')
    }
    manifest.host_permissions = hostPermissions

    addDevHotUiResources(manifest)

    return JSON.stringify(manifest, null, 4)
}

async function getAllowedRemoteImageHostPatterns(appDir) {
    const content = await readFile(
        resolve(appDir, ALLOWED_REMOTE_IMAGE_HOST_PATTERNS_PATH),
        'utf8',
    )
    const parsed = JSON.parse(content)
    if (!Array.isArray(parsed)) {
        throw new Error('Expected remote image host patterns to be an array')
    }
    return parsed
}

async function getGeneratedManifestContent({ appDir, manifestContent }) {
    const manifest = JSON.parse(manifestContent)
    const configuredOrigin =
        process.env.MEMEX_PUBLIC_ORIGIN?.trim() ||
        process.env.VITE_MEMEX_PUBLIC_ORIGIN?.trim()
    const deploymentOrigin =
        configuredOrigin && new URL(configuredOrigin).origin
    const allowedRemoteImageHostPatterns =
        await getAllowedRemoteImageHostPatterns(appDir)

    manifest.host_permissions = dedupeStrings([
        ...(Array.isArray(manifest.host_permissions)
            ? manifest.host_permissions
            : []),
        ...allowedRemoteImageHostPatterns,
    ])

    const csp = manifest.content_security_policy?.extension_pages
    if (typeof csp === 'string') {
        const [connectSegment, frameSegment] = csp.split('; frame-src ')
        const connectPrefix = 'connect-src '
        const connectBody = connectSegment.includes(connectPrefix)
            ? connectSegment
                  .slice(
                      connectSegment.indexOf(connectPrefix) +
                          connectPrefix.length,
                  )
                  .trim()
            : ''
        const connectSources =
            connectBody.length > 0 ? connectBody.split(/\s+/) : []
        const nextConnectSources = dedupeStrings([
            ...connectSources,
            ...getRemoteImageCspOrigins(allowedRemoteImageHostPatterns),
        ])

        const normalizedFrameSegment = (
            frameSegment ?? "'self' https://feedback.memex.garden/"
        )
            .trim()
            .replace(/;$/, '')

        manifest.content_security_policy.extension_pages = [
            "script-src 'self'",
            "object-src 'none'",
            `${connectPrefix}${nextConnectSources.join(' ')}`,
            `frame-src ${dedupeStrings([...normalizedFrameSegment.split(/\s+/), ...(deploymentOrigin ? [`${deploymentOrigin}/`] : [])]).join(' ')}`,
        ].join('; ')
    }

    return JSON.stringify(manifest, null, 4)
}

export function getExtensionOutDir(appDir) {
    return resolve(appDir, '../dist/client/extension')
}

export function getExtensionDevOutDir(appDir) {
    return resolve(appDir, '../dist/client/extension-dev')
}

export function getSharedPublicFilesSourceDirs(appDir) {
    return SHARED_PUBLIC_FILES_SOURCE_DIRS.map((dir) => resolve(appDir, dir))
}

export function getExtensionStaticWatchPaths(appDir) {
    return [
        ...getSharedPublicFilesSourceDirs(appDir).flatMap((sourceDir) =>
            EXTENSION_ASSET_DIRS.map((assetDir) =>
                resolve(sourceDir, assetDir),
            ),
        ),
        resolve(appDir, ALLOWED_REMOTE_IMAGE_HOST_PATTERNS_PATH),
        resolve(appDir, 'touchpoints/extension/manifest.json'),
        ...EXTENSION_STATIC_ENTRY_FILES.map((fileName) =>
            resolve(appDir, 'touchpoints/extension', fileName),
        ),
        ...OPTIONAL_EXTENSION_STATIC_ENTRY_FILES.map((fileName) =>
            resolve(appDir, 'touchpoints/extension', fileName),
        ),
    ]
}

export async function syncExtensionStaticFiles({
    appDir,
    mode = 'production',
    outDir = getExtensionOutDir(appDir),
    includeDevHotUiResources = mode !== 'production',
    writeStaticSyncToken = mode === 'development',
    // A dev build gets the dev manifest whichever backend its mode picks.
    useDevManifest = mode !== 'production',
}) {
    const releaseSyncLock = await acquireExtensionStaticSyncLock(appDir)

    try {
        await mkdir(outDir, { recursive: true })

        await rm(resolve(outDir, 'files'), {
            recursive: true,
            force: true,
        })
        await Promise.all(
            OBSOLETE_EXTENSION_ENTRY_FILES.map((fileName) =>
                rm(resolve(outDir, fileName), { force: true }),
            ),
        )
        if (!includeDevHotUiResources) {
            await Promise.all(
                CONTENT_SCRIPT_HOT_UI_OUTPUT_FILES.map((fileName) =>
                    rm(resolve(outDir, fileName), { force: true }),
                ),
            )
        }

        const destinationAssetsRoot = resolve(outDir, 'public/files')
        const bundledFontsDir = resolve(outDir, EXTENSION_BUNDLED_FONTS_DIR)
        const sharedPublicFilesSourceDirs =
            getSharedPublicFilesSourceDirs(appDir)

        for (const assetDir of EXTENSION_ASSET_DIRS) {
            const destinationDir = resolve(destinationAssetsRoot, assetDir)
            await mkdir(destinationDir, { recursive: true })
            const existingPaths = (await readdir(destinationDir)).map((name) =>
                resolve(destinationDir, name),
            )
            await Promise.all(
                existingPaths
                    .filter((path) => path !== bundledFontsDir)
                    .map((path) => rm(path, { recursive: true, force: true })),
            )

            for (const sourceDir of sharedPublicFilesSourceDirs) {
                await removeSharedAssetCopiesFromExtensionRoot({
                    sourceDir,
                    assetDir,
                    extensionOutDir: outDir,
                })
                await copyDirectoryIfPresent(
                    resolve(sourceDir, assetDir),
                    destinationDir,
                )
            }
        }

        const manifestPath = resolve(
            appDir,
            'touchpoints/extension/manifest.json',
        )
        const releaseVersionConfig = await readReleaseVersionConfig(
            resolve(appDir, '..'),
        )
        const manifestContent = JSON.stringify(
            applyReleaseVersionToExtensionManifest(
                JSON.parse(await readFile(manifestPath, 'utf-8')),
                releaseVersionConfig,
            ),
            null,
            4,
        )
        const generatedManifestContent = await getGeneratedManifestContent({
            appDir,
            manifestContent,
        })
        const outputManifestContent = useDevManifest
            ? getDevManifestContent(generatedManifestContent)
            : includeDevHotUiResources
              ? getManifestContentWithDevHotUiResources(
                    generatedManifestContent,
                )
              : generatedManifestContent

        await writeFile(resolve(outDir, 'manifest.json'), outputManifestContent)

        for (const fileName of EXTENSION_STATIC_ENTRY_FILES) {
            await copyFile(
                resolve(appDir, 'touchpoints/extension', fileName),
                resolve(outDir, fileName),
            )
        }

        for (const fileName of OPTIONAL_EXTENSION_STATIC_ENTRY_FILES) {
            try {
                await copyFile(
                    resolve(appDir, 'touchpoints/extension', fileName),
                    resolve(outDir, fileName),
                )
            } catch (error) {
                if (error?.code !== 'ENOENT') {
                    throw error
                }
            }
        }

        if (writeStaticSyncToken) {
            const token = `asset-sync-${Date.now()}`
            await writeFile(
                resolve(appDir, STATIC_SYNC_TOKEN_FILE),
                `export const extensionStaticSyncToken = '${token}'\n`,
            )
        }
    } finally {
        await releaseSyncLock()
    }
}
