/* global process, fetch, AbortSignal */
import { createHash, randomBytes } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import {
    chmod,
    mkdir,
    readdir,
    readFile,
    rename,
    rm,
    stat,
    symlink,
    writeFile,
} from 'node:fs/promises'
import path from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { selectReleaseArtifact } from './release-artifact.mjs'

function parseEnvironment(source) {
    return Object.fromEntries(
        source.split(/\r?\n/).flatMap((line) => {
            const match = line.match(/^([A-Z][A-Z0-9_]*)=(.*)$/)
            if (!match) return []
            let value = match[2]
            if (value.startsWith('"') && value.endsWith('"')) {
                value = value.slice(1, -1)
            }
            return [[match[1], value]]
        }),
    )
}

async function downloadAndVerifyArtifact(artifact, destinationPath) {
    const response = await fetch(artifact.url, {
        signal: AbortSignal.timeout(10 * 60 * 1000),
    })
    if (!response.ok || !response.body) {
        throw new Error(
            `Failed to download release artifact ${artifact.url} (HTTP ${response.status})`,
        )
    }
    const hash = createHash('sha256')
    await mkdir(path.dirname(destinationPath), { recursive: true })
    const out = createWriteStream(destinationPath, { mode: 0o600 })
    const nodeStream = Readable.fromWeb(response.body)
    nodeStream.on('data', (chunk) => hash.update(chunk))
    await pipeline(nodeStream, out)
    const actual = hash.digest('hex')
    if (actual !== artifact.sha256.toLowerCase()) {
        await rm(destinationPath, { force: true })
        throw new Error(
            `Release artifact checksum mismatch: expected ${artifact.sha256}, got ${actual}`,
        )
    }
}

export async function applyNativeRelease(params) {
    const {
        release,
        recordPreviousVersion,
        installRoot,
        homeRoot,
        stateRoot,
        envPath,
        log,
        run,
        runLauncher,
        pathExists,
        hasSystemdTarget,
        launcherCliPath,
        replaceEnvironmentValue,
        timestamp,
    } = params
    const artifact = selectReleaseArtifact(release)
    const previousEnvironment = (await pathExists(envPath))
        ? await readFile(envPath, 'utf8')
        : ''
    const previousValues = parseEnvironment(previousEnvironment)
    const previousVersion = previousValues.MEMEX_SERVER_VERSION ?? null
    await recordPreviousVersion(previousVersion)

    const systemd = await hasSystemdTarget()
    let systemdUser
    if (systemd) {
        const { stdout } = await run(
            'systemctl',
            ['show', '--property=User', '--value', 'memex-postgres.service'],
            { quiet: true },
        )
        systemdUser = stdout.trim()
        if (!systemdUser) {
            throw new Error('Memex PostgreSQL service has no configured user')
        }
    }

    let prepareIdentity
    if (process.platform === 'linux' && process.getuid() === 0) {
        const { uid, gid } = await stat(homeRoot)
        if (uid === 0) {
            throw new Error('The Memex home must belong to the service user')
        }
        prepareIdentity = { uid, gid }
    }

    const releasesParent = path.dirname(installRoot)
    const releasesDir = path.join(releasesParent, 'releases')
    const stagingDir = path.join(
        releasesDir,
        `${release.version}-${timestamp()}`,
    )
    const archivePath = path.join(
        stateRoot,
        'downloads',
        `${release.version}.tar.gz`,
    )

    log(`Downloading Memex ${release.version} (${artifact.platform})`)
    await downloadAndVerifyArtifact(artifact, archivePath)

    await mkdir(stagingDir, { recursive: true })
    await run('tar', ['-xzf', archivePath, '-C', stagingDir])
    await rm(archivePath, { force: true })

    // Support tarballs wrapped in a single top-level directory or flat.
    let unpackedRoot = stagingDir
    if (!(await pathExists(launcherCliPath(unpackedRoot)))) {
        const entries = await readdir(stagingDir, { withFileTypes: true })
        const subdir = entries.find((entry) => entry.isDirectory())
        if (
            subdir &&
            (await pathExists(
                launcherCliPath(path.join(stagingDir, subdir.name)),
            ))
        ) {
            unpackedRoot = path.join(stagingDir, subdir.name)
        }
    }
    if (!(await pathExists(launcherCliPath(unpackedRoot)))) {
        throw new Error(
            `Release ${release.version} archive does not contain server/launcher/cli.mjs`,
        )
    }

    log(
        `Installing binaries and frozen runtime dependencies for ${release.version}`,
    )
    await runLauncher(['install', 'all'], { installDir: unpackedRoot })

    const googleSecret =
        previousValues.GOOGLE_CLIENT_SECRET ||
        previousValues.GOOGLE_SECRET ||
        ''
    const githubSecret =
        previousValues.GITHUB_CLIENT_SECRET ||
        previousValues.GITHUB_SECRET ||
        ''
    const qdrantApiKey =
        previousValues.QDRANT_API_KEY?.trim() ||
        randomBytes(32).toString('base64url')
    let qdrantReadApiKey =
        previousValues.QDRANT_READ_API_KEY?.trim() ||
        randomBytes(32).toString('base64url')
    if (qdrantReadApiKey === qdrantApiKey) {
        qdrantReadApiKey = randomBytes(32).toString('base64url')
    }
    const releaseValues = {
        MEDIA_TRANSCRIPTION_SERVICE_TOKEN:
            previousValues.MEDIA_TRANSCRIPTION_SERVICE_TOKEN ||
            previousValues.MEDIA_TRANSCRIPTION_SHARED_TOKEN ||
            randomBytes(32).toString('base64url'),
        BACKGROUND_WORKER_SERVICE_TOKEN:
            previousValues.BACKGROUND_WORKER_SERVICE_TOKEN ||
            randomBytes(32).toString('base64url'),
        MEMEX_AUTH_MODE: previousValues.MEMEX_AUTH_MODE || 'serve',
        MEMEX_AUTH_GATEWAY_SECRET:
            previousValues.MEMEX_AUTH_GATEWAY_SECRET ||
            randomBytes(32).toString('base64url'),
        QDRANT_URL:
            previousValues.QDRANT_URL?.trim() || 'http://127.0.0.1:6333',
        QDRANT_PRIVATE_HTTP_HOST:
            previousValues.QDRANT_PRIVATE_HTTP_HOST?.trim() || '127.0.0.1',
        QDRANT_API_KEY: qdrantApiKey,
        QDRANT_READ_API_KEY: qdrantReadApiKey,
        QDRANT_COLLECTION:
            previousValues.QDRANT_COLLECTION?.trim() || 'memex_search_v1',
        QDRANT_SYNC_ENABLED:
            previousValues.QDRANT_SYNC_ENABLED?.trim() || 'true',
        PROVIDER_RUNTIME_CHATGPT_LOGIN_CLIENT_ID:
            previousValues.PROVIDER_RUNTIME_CHATGPT_LOGIN_CLIENT_ID ||
            'memex-chatgpt-self-hosted',
        PROVIDER_RUNTIME_CHATGPT_LOGIN_CLIENT_SECRET:
            previousValues.PROVIDER_RUNTIME_CHATGPT_LOGIN_CLIENT_SECRET ||
            randomBytes(32).toString('base64url'),
        PROVIDER_RUNTIME_CLAUDE_LOGIN_CLIENT_ID:
            previousValues.PROVIDER_RUNTIME_CLAUDE_LOGIN_CLIENT_ID ||
            'memex-claude-self-hosted',
        PROVIDER_RUNTIME_CLAUDE_LOGIN_CLIENT_SECRET:
            previousValues.PROVIDER_RUNTIME_CLAUDE_LOGIN_CLIENT_SECRET ||
            randomBytes(32).toString('base64url'),
        PROVIDER_RUNTIME_GROK_LOGIN_CLIENT_ID:
            previousValues.PROVIDER_RUNTIME_GROK_LOGIN_CLIENT_ID ||
            'memex-grok-self-hosted',
        PROVIDER_RUNTIME_GROK_LOGIN_CLIENT_SECRET:
            previousValues.PROVIDER_RUNTIME_GROK_LOGIN_CLIENT_SECRET ||
            randomBytes(32).toString('base64url'),
        ...(googleSecret
            ? {
                  GOOGLE_CLIENT_SECRET: googleSecret,
                  GOOGLE_SECRET: googleSecret,
              }
            : {}),
        ...(githubSecret
            ? {
                  GITHUB_CLIENT_SECRET: githubSecret,
                  GITHUB_SECRET: githubSecret,
              }
            : {}),
        MEMEX_SERVER_VERSION: release.version,
        MEMEX_MIN_EXTENSION_VERSION: release.minExtensionVersion,
        MEMEX_MAX_EXTENSION_VERSION: release.maxExtensionVersion,
        MEMEX_RECOMMENDED_EXTENSION_VERSION:
            release.recommendedExtensionVersion,
        MEMEX_SCHEMA_VERSION: String(release.schemaVersion),
        MEMEX_COMPATIBILITY_RECORD_ID: `${release.version}:protocol-${release.protocolVersion}`,
    }

    let nextEnvironment = previousEnvironment
    for (const [name, value] of Object.entries(releaseValues)) {
        nextEnvironment = replaceEnvironmentValue(nextEnvironment, name, value)
    }
    await mkdir(path.dirname(envPath), { recursive: true })
    await writeFile(envPath, nextEnvironment, { mode: 0o600 })
    await chmod(envPath, 0o600)

    // Atomically swap <installRoot> symlink to the new release directory.
    const nextLink = `${installRoot}.next-${Date.now()}`
    await symlink(unpackedRoot, nextLink)
    await rename(nextLink, installRoot)

    log(`Running prepare & migrations for ${release.version}`)
    await runLauncher(['prepare', '--skip-seed'], {
        installDir: installRoot,
        ...prepareIdentity,
    })

    if (systemd) {
        log('Reinstalling and restarting systemd units')
        await runLauncher(
            ['systemd', 'install', '--user', systemdUser, '--start'],
            { installDir: installRoot },
        )
    } else {
        log('Restarting native launcher services')
        await runLauncher(['stop', 'all'], { installDir: installRoot }).catch(
            () => undefined,
        )
        await runLauncher(['start', 'all'], { installDir: installRoot })
    }

    return { previousVersion }
}
