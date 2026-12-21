import { spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { existsSync } from 'node:fs'
import {
    access,
    chmod,
    lstat,
    mkdir,
    readFile,
    rename,
    rm,
    symlink,
    writeFile,
} from 'node:fs/promises'
import path from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import zlib from 'node:zlib'
import {
    detectPlatform,
    listManifestPrograms,
    loadManifest,
    programInstallDir,
    resolveProgramEntry,
} from './manifest.mjs'

const RECEIPT_FILENAME = '.installed.json'

async function pathExists(filePath) {
    try {
        await access(filePath)
        return true
    } catch {
        return false
    }
}

async function readReceipt(installDir) {
    try {
        return JSON.parse(
            await readFile(path.join(installDir, RECEIPT_FILENAME), 'utf8'),
        )
    } catch {
        return null
    }
}

export async function isProgramInstalled(cacheDir, entry) {
    const installDir = programInstallDir(cacheDir, entry)
    const receipt = await readReceipt(installDir)
    if (!receipt || receipt.sha256 !== entry.sha256) return false
    for (const relPath of Object.values(entry.binaries)) {
        if (!(await pathExists(path.join(installDir, relPath)))) return false
    }
    return true
}

async function downloadAndVerify(url, expectedSha256, destinationFile, log) {
    await mkdir(path.dirname(destinationFile), { recursive: true })
    const response = await fetch(url, {
        redirect: 'follow',
        signal: AbortSignal.timeout(300_000),
    })
    if (!response.ok || !response.body) {
        throw new Error(`Download failed (${response.status}) for ${url}`)
    }
    const contentLength = Number(response.headers.get('content-length') || 0)
    const hash = createHash('sha256')
    let bytes = 0
    let lastReportAt = Date.now()

    await pipeline(
        Readable.fromWeb(response.body),
        new Transform({
            transform(chunk, _encoding, callback) {
                hash.update(chunk)
                bytes += chunk.length
                const now = Date.now()
                if (now - lastReportAt >= 3_000) {
                    const mb = (bytes / (1024 * 1024)).toFixed(1)
                    const total = contentLength
                        ? ` / ${(contentLength / (1024 * 1024)).toFixed(1)} MiB`
                        : ''
                    log(`  downloaded ${mb} MiB${total}...`)
                    lastReportAt = now
                }
                callback(null, chunk)
            },
        }),
        createWriteStream(destinationFile, { flags: 'wx', mode: 0o600 }),
    )

    const actualSha256 = hash.digest('hex')
    if (actualSha256 !== expectedSha256) {
        throw new Error(
            `SHA-256 mismatch for ${url}: expected ${expectedSha256}, got ${actualSha256}`,
        )
    }
    return bytes
}

function runCommand(
    command,
    args,
    { stdinStream = null, cwd, env, inherit = false } = {},
) {
    return new Promise((resolve, reject) => {
        const child = spawn(command, args, {
            cwd,
            env,
            stdio: inherit
                ? 'inherit'
                : [stdinStream ? 'pipe' : 'ignore', 'pipe', 'pipe'],
        })
        let stderr = ''
        if (!inherit && child.stderr) {
            child.stderr.on('data', (chunk) => {
                stderr += chunk
            })
        }
        child.on('error', reject)
        const closePromise = new Promise((resolveClose, rejectClose) => {
            child.on('close', (code) => {
                if (code === 0) resolveClose()
                else
                    rejectClose(
                        new Error(
                            `${command} ${args.join(' ')} exited with ${code}${stderr.trim() ? `: ${stderr.trim()}` : ''}`,
                        ),
                    )
            })
        })
        if (stdinStream && child.stdin) {
            Promise.all([pipeline(stdinStream, child.stdin), closePromise]).then(
                () => resolve(),
                reject,
            )
        } else {
            closePromise.then(resolve, reject)
        }
    })
}

async function unpackArchive(archivePath, entry, stagingDir) {
    await mkdir(stagingDir, { recursive: true })
    const stripArgs =
        entry.stripComponents > 0
            ? [`--strip-components=${entry.stripComponents}`]
            : []

    if (entry.format === 'tar.zst') {
        if (typeof zlib.createZstdDecompress !== 'function') {
            throw new Error(
                'Node zstd decompression (zlib.createZstdDecompress) is unavailable in this Node runtime; use Node >= 22.15 or Node 24.',
            )
        }
        const decompressed = createReadStream(archivePath).pipe(
            zlib.createZstdDecompress(),
        )
        await runCommand('tar', ['-xf', '-', ...stripArgs, '-C', stagingDir], {
            stdinStream: decompressed,
        })
    } else if (entry.format === 'tar.gz') {
        const decompressed = createReadStream(archivePath).pipe(
            zlib.createGunzip(),
        )
        await runCommand('tar', ['-xf', '-', ...stripArgs, '-C', stagingDir], {
            stdinStream: decompressed,
        })
    } else if (entry.format === 'tar.xz') {
        // Node built-in zlib does not include liblzma; system tar -xJf works
        // natively on macOS (bsdtar/liblzma) and Linux (GNU tar + xz).
        await runCommand('tar', [
            '-xJf',
            archivePath,
            ...stripArgs,
            '-C',
            stagingDir,
        ])
    } else if (entry.format === 'gz') {
        const targetFile = path.join(
            stagingDir,
            entry.binaryFilename ?? entry.name,
        )
        await pipeline(
            createReadStream(archivePath),
            zlib.createGunzip(),
            createWriteStream(targetFile, { mode: 0o755 }),
        )
        await chmod(targetFile, 0o755)
    } else if (entry.format === 'raw') {
        const targetFile = path.join(
            stagingDir,
            entry.binaryFilename ?? entry.name,
        )
        await rename(archivePath, targetFile)
        await chmod(targetFile, 0o755)
    } else {
        throw new Error(`Unsupported archive format "${entry.format}"`)
    }
}

export async function installProgram({
    cacheDir,
    programName,
    platform = detectPlatform(),
    force = false,
    log = (line) => process.stdout.write(`[launcher] ${line}\n`),
}) {
    const manifest = await loadManifest()
    const entry = resolveProgramEntry(manifest, programName, platform)
    const installDir = programInstallDir(cacheDir, entry)

    if (!force && (await isProgramInstalled(cacheDir, entry))) {
        log(
            `${entry.name} ${entry.version} (${entry.platform}) already installed at ${installDir}`,
        )
        return { entry, installDir, cached: true }
    }

    const workDir = path.join(
        cacheDir,
        '.tmp',
        `${entry.name}-${entry.version}-${randomUUID()}`,
    )
    const archivePath = path.join(workDir, `download.${entry.format}`)
    const stagingDir = path.join(workDir, 'unpacked')

    try {
        await mkdir(workDir, { recursive: true })
        log(`Downloading ${entry.name} ${entry.version} (${entry.platform})...`)
        const bytes = await downloadAndVerify(
            entry.url,
            entry.sha256,
            archivePath,
            log,
        )
        log(
            `Verified SHA-256 for ${entry.name} (${(bytes / (1024 * 1024)).toFixed(1)} MiB). Unpacking (${entry.format})...`,
        )
        await unpackArchive(archivePath, entry, stagingDir)

        for (const [binName, relPath] of Object.entries(entry.binaries)) {
            const fullPath = path.join(stagingDir, relPath)
            if (!(await pathExists(fullPath))) {
                throw new Error(
                    `Expected binary "${binName}" at ${relPath} was not found after unpacking ${entry.name}`,
                )
            }
        }

        await writeFile(
            path.join(stagingDir, RECEIPT_FILENAME),
            `${JSON.stringify(
                {
                    name: entry.name,
                    version: entry.version,
                    platform: entry.platform,
                    sha256: entry.sha256,
                    url: entry.url,
                    installedAt: new Date().toISOString(),
                },
                null,
                2,
            )}\n`,
            { mode: 0o644 },
        )

        await mkdir(path.dirname(installDir), { recursive: true })
        await rm(installDir, { recursive: true, force: true })
        await rename(stagingDir, installDir)
        log(`Installed ${entry.name} ${entry.version} -> ${installDir}`)
        return { entry, installDir, cached: false }
    } finally {
        await rm(workDir, { recursive: true, force: true }).catch(() => {})
    }
}

export async function installPrograms({
    cacheDir,
    targets = ['all'],
    platform = detectPlatform(),
    force = false,
    includeOptional = true,
    log = (line) => process.stdout.write(`[launcher] ${line}\n`),
}) {
    const manifest = await loadManifest()
    const resolvedTargets =
        targets.length === 0 || targets.includes('all')
            ? listManifestPrograms(manifest, { includeOptional })
            : targets
    const results = []
    for (const programName of resolvedTargets) {
        results.push(
            await installProgram({
                cacheDir,
                programName,
                platform,
                force,
                log,
            }),
        )
    }
    return results
}

export const PINNED_PNPM_VERSION = '12.26.0'

export const SELF_HOSTED_NODE_DEPENDENCY_PACKAGES = [
    {
        name: 'runtime-dependencies',
        relDir: 'client/touchpoints/self-hosting/runtime-dependencies',
        linkRootNodeModules: true,
    },
    {
        name: 'auth',
        relDir: 'server/services/railway/auth',
        linkRootNodeModules: false,
    },
    {
        name: 'storage-gateway',
        relDir: 'server/services/railway/storage-gateway',
        linkRootNodeModules: false,
    },
]

const NODE_DEPS_RECEIPT_FILENAME = '.memex-node-deps.json'

function findExecutableOnPath(name, extraDirs = []) {
    const searchDirs = [
        ...extraDirs.filter(Boolean),
        ...(process.env.PATH ?? '').split(path.delimiter).filter(Boolean),
    ]
    for (const dir of searchDirs) {
        const candidate = path.join(dir, name)
        if (existsSync(candidate)) return candidate
    }
    return null
}

export function resolvePnpmInvoker(nodeBin = process.execPath) {
    const nodeDir = path.dirname(nodeBin)
    const pnpmBin = findExecutableOnPath('pnpm', [nodeDir])
    if (pnpmBin) {
        return {
            command: pnpmBin,
            prefixArgs: [],
            strategy: 'pnpm',
        }
    }
    const corepackBin = findExecutableOnPath('corepack', [nodeDir])
    if (corepackBin) {
        return {
            command: corepackBin,
            prefixArgs: [`pnpm@${PINNED_PNPM_VERSION}`],
            strategy: 'corepack',
        }
    }
    const npmBin = findExecutableOnPath('npm', [nodeDir])
    if (npmBin) {
        return {
            command: npmBin,
            prefixArgs: ['exec', '--yes', '--', `pnpm@${PINNED_PNPM_VERSION}`],
            strategy: 'npm-exec',
        }
    }
    throw new Error(
        'Could not locate pnpm, corepack, or npm alongside Node 24 to install production dependencies from pnpm-lock.yaml.',
    )
}

async function computeNodeDepsFingerprint(pkgDir, nodeBin) {
    const hash = createHash('sha256')
    hash.update(`${process.platform}:${process.arch}:${nodeBin}\n`)
    hash.update(await readFile(path.join(pkgDir, 'package.json')))
    hash.update(await readFile(path.join(pkgDir, 'pnpm-lock.yaml')))
    return hash.digest('hex')
}

async function ensureRootNodeModulesLink(repoRoot, runtimeNodeModulesDir, log) {
    const rootNodeModules = path.join(repoRoot, 'node_modules')
    try {
        const stats = await lstat(rootNodeModules)
        if (stats.isSymbolicLink()) {
            await rm(rootNodeModules, { force: true })
        } else {
            // Preserve real monorepo node_modules directories untouched.
            return
        }
    } catch (error) {
        if (!error || typeof error !== 'object' || error.code !== 'ENOENT') {
            throw error
        }
    }
    const relativeTarget = path.relative(repoRoot, runtimeNodeModulesDir)
    await symlink(relativeTarget, rootNodeModules, 'dir')
    log(`Linked ${rootNodeModules} -> ${relativeTarget}`)
}

export async function installSelfHostedNodeDependencies({
    repoRoot,
    nodeBin = process.execPath,
    force = false,
    log = (line) => process.stdout.write(`[launcher] ${line}\n`),
}) {
    const invoker = resolvePnpmInvoker(nodeBin)
    const nodeDir = path.dirname(nodeBin)
    const env = {
        ...process.env,
        PATH: `${nodeDir}${path.delimiter}${process.env.PATH ?? ''}`,
        COREPACK_ENABLE_DOWNLOAD_PROMPT: '0',
        CI: 'true',
        NODE_ENV: 'production',
    }
    const results = []

    for (const pkg of SELF_HOSTED_NODE_DEPENDENCY_PACKAGES) {
        const pkgDir = path.join(repoRoot, pkg.relDir)
        const pkgJsonPath = path.join(pkgDir, 'package.json')
        const lockfilePath = path.join(pkgDir, 'pnpm-lock.yaml')
        if (!existsSync(pkgJsonPath) || !existsSync(lockfilePath)) {
            log(
                `Skipping Node dependencies for ${pkg.name}: package.json or pnpm-lock.yaml not found in ${pkgDir}.`,
            )
            continue
        }

        const nodeModulesDir = path.join(pkgDir, 'node_modules')
        const receiptPath = path.join(
            nodeModulesDir,
            NODE_DEPS_RECEIPT_FILENAME,
        )
        const fingerprint = await computeNodeDepsFingerprint(pkgDir, nodeBin)
        if (!force && existsSync(receiptPath)) {
            try {
                const receipt = JSON.parse(await readFile(receiptPath, 'utf8'))
                if (receipt?.fingerprint === fingerprint) {
                    log(
                        `Node production dependencies for ${pkg.name} already up to date (${pkg.relDir}).`,
                    )
                    if (pkg.linkRootNodeModules) {
                        await ensureRootNodeModulesLink(
                            repoRoot,
                            nodeModulesDir,
                            log,
                        )
                    }
                    results.push({ name: pkg.name, dir: pkgDir, cached: true })
                    continue
                }
            } catch {
                // Reinstall below if receipt is unreadable.
            }
        }

        log(
            `Installing frozen production Node dependencies for ${pkg.name} via ${invoker.strategy} (${pkg.relDir})...`,
        )
        // Each package has its own pnpm-workspace.yaml (allowBuilds,
        // minimumReleaseAge), so pnpm takes it as the workspace root;
        // --ignore-workspace would skip those settings and fail the install.
        await runCommand(
            invoker.command,
            [...invoker.prefixArgs, 'install', '--frozen-lockfile', '--prod'],
            {
                cwd: pkgDir,
                env,
                inherit: true,
            },
        )
        await mkdir(nodeModulesDir, { recursive: true })
        await writeFile(
            receiptPath,
            `${JSON.stringify(
                {
                    name: pkg.name,
                    fingerprint,
                    strategy: invoker.strategy,
                    installedAt: new Date().toISOString(),
                },
                null,
                2,
            )}\n`,
            { mode: 0o644 },
        )
        if (pkg.linkRootNodeModules) {
            await ensureRootNodeModulesLink(repoRoot, nodeModulesDir, log)
        }
        results.push({ name: pkg.name, dir: pkgDir, cached: false })
    }

    return results
}

