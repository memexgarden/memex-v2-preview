/* global URL, fetch, AbortSignal, Buffer */
import { createHash, createPublicKey, verify } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

const repoRoot = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../..',
)
const push = process.argv.includes('--push')
const localOnly =
    process.argv.includes('--local-only') ||
    process.env.MEMEX_RELEASE_LOCAL_ONLY === 'true'
const skipRuntimeBuild =
    process.argv.includes('--skip-runtime-build') ||
    process.env.MEMEX_SKIP_RUNTIME_BUILD === 'true'
const releaseConfig = JSON.parse(
    await readFile(path.join(repoRoot, 'config/release-version.json'), 'utf8'),
)
const launcherManifestRaw = await readFile(
    path.join(repoRoot, 'server/launcher/manifest.json'),
    'utf8',
)
const launcherManifest = JSON.parse(launcherManifestRaw)
const launcherManifestSha256 = createHash('sha256')
    .update(launcherManifestRaw)
    .digest('hex')
const version = releaseConfig.version
const outputRoot = path.join(repoRoot, 'dist/release/self-hosting')
const obfuscateSelfHosted = process.env.MEMEX_SELF_HOSTED_OBFUSCATE === 'true'
const minExtensionVersion = process.env.MEMEX_MIN_EXTENSION_VERSION?.trim()
const maxExtensionVersion = process.env.MEMEX_MAX_EXTENSION_VERSION?.trim()
const recommendedExtensionVersion =
    process.env.MEMEX_RECOMMENDED_EXTENSION_VERSION?.trim()
const schemaVersion = Number(process.env.MEMEX_SCHEMA_VERSION)
const releaseManifestUrl = process.env.MEMEX_RELEASE_MANIFEST_URL?.trim()

if (
    !minExtensionVersion ||
    !maxExtensionVersion ||
    !recommendedExtensionVersion ||
    !Number.isInteger(schemaVersion) ||
    schemaVersion < 0 ||
    !releaseManifestUrl
) {
    throw new Error(
        'MEMEX_MIN_EXTENSION_VERSION, MEMEX_MAX_EXTENSION_VERSION, MEMEX_RECOMMENDED_EXTENSION_VERSION, MEMEX_SCHEMA_VERSION, and MEMEX_RELEASE_MANIFEST_URL are required',
    )
}

function parseHeaders(name) {
    const source = process.env[name]?.trim()
    if (!source) return {}
    const value = JSON.parse(source)
    if (
        !value ||
        typeof value !== 'object' ||
        Array.isArray(value) ||
        Object.values(value).some((entry) => typeof entry !== 'string')
    ) {
        throw new Error(`${name} must be a JSON object of string headers`)
    }
    return value
}

const commonUploadHeaders = parseHeaders('MEMEX_RELEASE_UPLOAD_HEADERS_JSON')
const bundleUploadUrl = process.env.MEMEX_BUNDLE_UPLOAD_URL?.trim()
const macosInstallerUploadUrl =
    process.env.MEMEX_MACOS_INSTALLER_UPLOAD_URL?.trim()
const releaseManifestUploadUrl =
    process.env.MEMEX_RELEASE_MANIFEST_UPLOAD_URL?.trim()
const includeMacosInstaller =
    process.env.MEMEX_INCLUDE_MACOS_INSTALLER === 'true'

if (push && !localOnly) {
    const requiredUploads = [
        ['MEMEX_BUNDLE_UPLOAD_URL', bundleUploadUrl],
        ['MEMEX_RELEASE_MANIFEST_UPLOAD_URL', releaseManifestUploadUrl],
        ...(includeMacosInstaller
            ? [['MEMEX_MACOS_INSTALLER_UPLOAD_URL', macosInstallerUploadUrl]]
            : []),
    ]
    for (const [name, value] of requiredUploads) {
        if (!value)
            throw new Error(`${name} is required unless --local-only is used`)
        void new URL(value)
    }
}

async function uploadArtifact({
    label,
    uploadUrl,
    bytes,
    contentType,
    headersEnvironment,
}) {
    if (!uploadUrl) {
        throw new Error(`${label} upload URL is missing`)
    }
    void new URL(uploadUrl)
    const headers = {
        'content-type': contentType,
        ...commonUploadHeaders,
        ...parseHeaders(headersEnvironment),
    }
    const response = await fetch(uploadUrl, {
        method: 'PUT',
        headers,
        body: bytes,
        redirect: 'error',
        signal: AbortSignal.timeout(15 * 60_000),
    })
    if (!response.ok) {
        const responseText = await response.text()
        throw new Error(
            `${label} upload failed (${response.status}): ${responseText.slice(0, 500)}`,
        )
    }
    process.stdout.write(`${label} uploaded\n`)
}

const parseVersion = (value) => {
    const parts = value.split('.')
    if (
        parts.length < 3 ||
        parts.length > 4 ||
        parts.some((part) => !/^\d+$/.test(part) || Number(part) > 65_535)
    ) {
        throw new Error(`Invalid Memex version: ${value}`)
    }
    return [...parts.map(Number), ...Array(4 - parts.length).fill(0)]
}

const compareVersions = (left, right) => {
    const leftParts = parseVersion(left)
    const rightParts = parseVersion(right)
    for (let index = 0; index < 4; index += 1) {
        if (leftParts[index] !== rightParts[index]) {
            return leftParts[index] - rightParts[index]
        }
    }
    return 0
}

parseVersion(version)
if (
    compareVersions(minExtensionVersion, recommendedExtensionVersion) > 0 ||
    compareVersions(recommendedExtensionVersion, maxExtensionVersion) > 0
) {
    throw new Error(
        'Recommended extension version must be inside the supported range',
    )
}

if (!push) {
    process.stdout.write(
        [
            `Dry run only. Release ${version} (native launcher tarball) would build:`,
            `  Launcher manifest: server/launcher/manifest.json (sha256:${launcherManifestSha256.slice(0, 12)}..., programs: ${Object.keys(launcherManifest.programs ?? {}).join(', ')})`,
            `  Bundle archive: dist/release/self-hosting/memex-self-hosted-${version}.tar.gz`,
            `  Obfuscation: ${obfuscateSelfHosted ? 'enabled (MEMEX_SELF_HOSTED_OBFUSCATE=true)' : 'disabled (default)'}`,
            'Re-run with --push (or --push --local-only) to build the release artifacts.',
        ].join('\n') + '\n',
    )
    process.exit(0)
}

await rm(outputRoot, { recursive: true, force: true })
await mkdir(outputRoot, { recursive: true })

if (!skipRuntimeBuild) {
    execFileSync(
        process.execPath,
        ['scripts/build-tools/build-self-hosted-runtime.mjs'],
        {
            cwd: repoRoot,
            stdio: 'inherit',
            env: {
                ...process.env,
                MEMEX_SELF_HOSTED_OBFUSCATE: obfuscateSelfHosted
                    ? 'true'
                    : 'false',
            },
        },
    )
}

const bundleRoot = path.join(outputRoot, 'bundle')
execFileSync(
    process.execPath,
    ['scripts/build-tools/build-self-hosting-bundle.mjs'],
    {
        cwd: repoRoot,
        stdio: 'inherit',
        env: {
            ...process.env,
            MEMEX_SELF_HOSTED_BUNDLE_OUT: bundleRoot,
            MEMEX_SELF_HOSTED_OBFUSCATE: obfuscateSelfHosted ? 'true' : 'false',
        },
    },
)
const bundleArchive = path.join(
    outputRoot,
    `memex-self-hosted-${version}.tar.gz`,
)
execFileSync('tar', ['-czf', bundleArchive, '-C', outputRoot, 'bundle'])
const bundleBytes = await readFile(bundleArchive)
const bundleSha256 = createHash('sha256').update(bundleBytes).digest('hex')
const bundleUrl = process.env.MEMEX_BUNDLE_DOWNLOAD_URL?.trim()
const macosInstallerUrl = process.env.MEMEX_MACOS_INSTALLER_URL?.trim()
const releaseNotesUrl = process.env.MEMEX_RELEASE_NOTES_URL?.trim()
if (!bundleUrl || !releaseNotesUrl) {
    throw new Error(
        'MEMEX_BUNDLE_DOWNLOAD_URL and MEMEX_RELEASE_NOTES_URL are required',
    )
}

let macosInstallerBytes = null
let macosInstallerSha256 = null
if (includeMacosInstaller && !macosInstallerUrl) {
    throw new Error(
        'MEMEX_MACOS_INSTALLER_URL is required when MEMEX_INCLUDE_MACOS_INSTALLER=true',
    )
}
let macosInstallerFile = includeMacosInstaller
    ? process.env.MEMEX_MACOS_INSTALLER_FILE?.trim()
    : null
if (includeMacosInstaller && !macosInstallerFile) {
    if (process.platform !== 'darwin') {
        throw new Error(
            'Build the universal signed macOS package on macOS and set MEMEX_MACOS_INSTALLER_FILE',
        )
    }
    for (const name of [
        'MEMEX_APPLE_APPLICATION_IDENTITY',
        'MEMEX_APPLE_INSTALLER_IDENTITY',
        'MEMEX_APPLE_NOTARY_PROFILE',
    ]) {
        if (!process.env[name]?.trim()) {
            throw new Error(
                `${name} is required for a distributable macOS release`,
            )
        }
    }
    const macosOutput = path.join(outputRoot, 'macos')
    execFileSync(
        'sh',
        ['scripts/build-tools/build-self-hosted-macos-installer.sh'],
        {
            cwd: repoRoot,
            stdio: 'inherit',
            env: {
                ...process.env,
                MEMEX_SELF_HOSTED_BUNDLE_DIR: bundleRoot,
                MEMEX_MACOS_INSTALLER_OUT: macosOutput,
            },
        },
    )
    macosInstallerFile = path.join(
        macosOutput,
        `Memex-Self-Hosted-${version}.pkg`,
    )
}
if (macosInstallerFile) {
    const resolvedMacosInstallerFile = path.resolve(macosInstallerFile)
    macosInstallerBytes = await readFile(resolvedMacosInstallerFile)
    const macosInstallerStat = await stat(resolvedMacosInstallerFile)
    if (!macosInstallerStat.isFile() || macosInstallerBytes.byteLength === 0) {
        throw new Error(
            'MEMEX_MACOS_INSTALLER_FILE must point to a non-empty package',
        )
    }
    macosInstallerSha256 = createHash('sha256')
        .update(macosInstallerBytes)
        .digest('hex')
}

async function loadPreviousReleases(filePath) {
    const document = JSON.parse(await readFile(filePath, 'utf8'))
    let payload = document
    if (typeof document.payload === 'string') {
        const keyId = process.env.MEMEX_SIGNING_KEY_ID?.trim()
        const privateKeyPath =
            process.env.MEMEX_SIGNING_PRIVATE_KEY_FILE?.trim()
        if (!keyId || !privateKeyPath) {
            throw new Error(
                'Signing key configuration is required to verify the previous manifest',
            )
        }
        if (document.algorithm !== 'Ed25519' || document.keyId !== keyId) {
            throw new Error(
                'Previous release manifest signing identity is invalid',
            )
        }
        const payloadBytes = Buffer.from(document.payload, 'base64url')
        const publicKey = createPublicKey(
            await readFile(privateKeyPath, 'utf8'),
        )
        if (
            !verify(
                null,
                payloadBytes,
                publicKey,
                Buffer.from(document.signature ?? '', 'base64url'),
            )
        ) {
            throw new Error('Previous release manifest signature is invalid')
        }
        payload = JSON.parse(payloadBytes.toString('utf8'))
    } else if (process.env.MEMEX_ALLOW_UNSIGNED_PREVIOUS_RELEASES !== 'true') {
        throw new Error(
            'Previous release manifest must be signed; set MEMEX_ALLOW_UNSIGNED_PREVIOUS_RELEASES=true only for an initial migration',
        )
    }
    if (!payload || !Array.isArray(payload.releases)) {
        throw new Error('Previous release manifest does not contain releases')
    }
    return payload.releases
}

const previousReleases = process.env.MEMEX_PREVIOUS_RELEASES_FILE
    ? await loadPreviousReleases(process.env.MEMEX_PREVIOUS_RELEASES_FILE)
    : []
const releaseChannel = process.env.MEMEX_RELEASE_CHANNEL || 'stable'
if (!['stable', 'beta'].includes(releaseChannel)) {
    throw new Error('MEMEX_RELEASE_CHANNEL must be stable or beta')
}

const record = {
    version,
    runtime: 'native',
    publishedAt: new Date().toISOString(),
    protocolVersion: 1,
    schemaVersion,
    minExtensionVersion,
    maxExtensionVersion,
    recommendedExtensionVersion,
    launcher: {
        manifestVersion: launcherManifest.version ?? 1,
        manifestSha256: launcherManifestSha256,
        programs: Object.keys(launcherManifest.programs ?? {}),
    },
    artifacts: [
        ...['linux-amd64', 'linux-arm64', 'darwin-arm64'].map((platform) => ({
            platform,
            url: bundleUrl,
            sha256: bundleSha256,
            size: bundleBytes.byteLength,
        })),
        ...(macosInstallerBytes && macosInstallerUrl && macosInstallerSha256
            ? [
                  {
                      platform: 'macos-universal',
                      url: macosInstallerUrl,
                      sha256: macosInstallerSha256,
                      size: macosInstallerBytes.byteLength,
                  },
              ]
            : []),
    ],
    releaseNotesUrl,
    requiresBackup: true,
}

const payloadPath = path.join(outputRoot, 'release-manifest-payload.json')
await writeFile(
    payloadPath,
    `${JSON.stringify(
        {
            schemaVersion: 1,
            channel: releaseChannel,
            generatedAt: new Date().toISOString(),
            releases: [record, ...previousReleases].filter(
                (candidate, index, all) =>
                    all.findIndex(
                        (item) => item.version === candidate.version,
                    ) === index,
            ),
        },
        null,
        2,
    )}\n`,
)
execFileSync(
    process.execPath,
    [
        'scripts/build-tools/sign-self-hosted-document.mjs',
        payloadPath,
        path.join(outputRoot, 'release-manifest.json'),
    ],
    { cwd: repoRoot, stdio: 'inherit', env: process.env },
)
const manifestPath = path.join(outputRoot, 'release-manifest.json')
if (!localOnly) {
    await uploadArtifact({
        label: 'Native self-hosted release bundle',
        uploadUrl: bundleUploadUrl,
        bytes: bundleBytes,
        contentType: 'application/gzip',
        headersEnvironment: 'MEMEX_BUNDLE_UPLOAD_HEADERS_JSON',
    })
    if (macosInstallerBytes) {
        await uploadArtifact({
            label: 'macOS installer',
            uploadUrl: macosInstallerUploadUrl,
            bytes: macosInstallerBytes,
            contentType: 'application/octet-stream',
            headersEnvironment: 'MEMEX_MACOS_INSTALLER_UPLOAD_HEADERS_JSON',
        })
    }
    await uploadArtifact({
        label: 'Signed release manifest',
        uploadUrl: releaseManifestUploadUrl,
        bytes: await readFile(manifestPath),
        contentType: 'application/json',
        headersEnvironment: 'MEMEX_RELEASE_MANIFEST_UPLOAD_HEADERS_JSON',
    })
}
process.stdout.write(
    `Self-hosted release ${version} ${localOnly ? 'created locally' : 'published'} from ${outputRoot}\n`,
)
