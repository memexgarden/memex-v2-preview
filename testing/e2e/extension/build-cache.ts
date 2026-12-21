import { type ChildProcess, spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import {
    lstat,
    mkdir,
    readdir,
    realpath,
    rename,
    rm,
    stat,
    symlink,
    utimes,
    writeFile,
} from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { buildInputHash, buildParts } from '../scripts/build-inputs.ts'

/**
 * Extension test builds, kept by the hash of what they read in
 * `.cache/e2e/_build/ext/<hash>/`, so a build of the same sources for the
 * same instance is made once. A finished folder never changes.
 */

// Raise when the build command or the folder layout changes.
const EXTENSION_BUILD_SCHEMA = 1
// Builds kept besides the ones in use; a build is about the size of the
// extension's dist folder.
const KEEP_BUILDS = 8

/** What a test build embeds besides its sources: the instance it signs into. */
export interface ExtensionBuildTarget {
    serverOrigin: string
    publishableKey: string
}

export function extensionBuildRoot(repoRoot: string): string {
    return resolve(repoRoot, '.cache/e2e/_build/ext')
}

/** The env `build:ext` gets on top of the caller's. */
function buildEnv(target: ExtensionBuildTarget): Record<string, string> {
    return {
        // The instance this build signs into: a self-hosted build for it.
        MEMEX_PUBLIC_ORIGIN: target.serverOrigin,
        VITE_MEMEX_PUBLISHABLE_KEY: target.publishableKey,
        // Test builds never report to Memex's real Sentry.
        MEMEX_DISABLE_SENTRY: '1',
    }
}

/**
 * Hashes the extension build's inputs as `e2e:ns build` hashes its web part
 * (the extension reads the same client/ and common/ sources), plus the
 * instance origin and key the build embeds. With `treeish` it hashes that
 * commit without a checkout; the git-ignored env files are always read from
 * `repoRoot`, because a base build gets this checkout's copies.
 */
export function extensionBuildHash(options: {
    repoRoot: string
    target: ExtensionBuildTarget
    treeish?: string
}): Promise<string> {
    const web = buildParts.web
    return buildInputHash({
        repoRoot: options.repoRoot,
        treeish: options.treeish,
        prefix: `extension ${EXTENSION_BUILD_SCHEMA}\0node ${process.version}\0`,
        paths: web.paths,
        ignoredFiles: web.ignoredFiles,
        envNames: web.envNames,
        envPrefixes: web.envPrefixes,
        env: { ...process.env, ...buildEnv(options.target) },
    })
}

/** The Vite env files a build reads, to copy into a base export. */
export const extensionBuildEnvFiles: readonly string[] =
    buildParts.web.ignoredFiles

/**
 * The cached build for `hash`, built from `sourceRoot` when missing.
 * `cacheRepoRoot` is the checkout whose `.cache` keeps the builds.
 */
export async function ensureExtensionBuild(options: {
    cacheRepoRoot: string
    sourceRoot: string
    hash: string
    target: ExtensionBuildTarget
    log: (line: string) => void
    /** Gets the build's process, run in its own process group, to cancel it. */
    onSpawn?: (child: ChildProcess) => void
}): Promise<{ dir: string; reused: boolean; seconds: number }> {
    const root = extensionBuildRoot(options.cacheRepoRoot)
    const dir = join(root, options.hash)
    if (existsSync(join(dir, 'manifest.json'))) {
        const now = new Date()
        await utimes(dir, now, now)
        options.log(`reusing extension build ${options.hash} (${dir})`)
        return { dir, reused: true, seconds: 0 }
    }
    await mkdir(root, { recursive: true })
    const staging = `${dir}.building-${process.pid}`
    await rm(staging, { recursive: true, force: true })
    options.log(`building extension ${options.hash} from ${options.sourceRoot}`)
    const started = Date.now()
    await runBuild(options.sourceRoot, options.onSpawn, {
        ...buildEnv(options.target),
        MEMEX_EXTENSION_OUT_DIR: staging,
    })
    if (existsSync(join(dir, 'manifest.json'))) {
        // Another run built the same inputs meanwhile.
        await rm(staging, { recursive: true, force: true })
    } else {
        await rm(dir, { recursive: true, force: true })
        await rename(staging, dir)
    }
    const seconds = Math.round((Date.now() - started) / 1000)
    options.log(`built extension ${options.hash} in ${seconds} s`)
    await pruneBuilds(root, dir)
    return { dir, reused: false, seconds }
}

function runBuild(
    cwd: string,
    onSpawn: ((child: ChildProcess) => void) | undefined,
    env: Record<string, string>,
): Promise<void> {
    const child = spawn('pnpm', ['--filter', 'client', 'run', 'build:ext'], {
        cwd,
        stdio: 'inherit',
        // A caller that cancels it signals its process group.
        detached: Boolean(onSpawn),
        env: { ...process.env, ...env },
    })
    onSpawn?.(child)
    return new Promise((resolvePromise, reject) => {
        child.on('error', reject)
        child.on('exit', (code) =>
            code === 0
                ? resolvePromise()
                : reject(new Error(`build:ext in ${cwd} exited with ${code}`)),
        )
    })
}

function processAlive(pid: number): boolean {
    try {
        process.kill(pid, 0)
        return true
    } catch {
        return false
    }
}

/** The builds that a namespace links to (`.cache/e2e/<ns>/extension`). */
async function linkedBuilds(cacheRoot: string): Promise<Set<string>> {
    const linked = new Set<string>()
    for (const entry of await readdir(cacheRoot, { withFileTypes: true })) {
        if (!entry.isDirectory() || entry.name.startsWith('_')) continue
        try {
            linked.add(await realpath(join(cacheRoot, entry.name, 'extension')))
        } catch {
            // That namespace has no extension build.
        }
    }
    return linked
}

/**
 * Keeps the builds in use (this one and each a namespace links to), the
 * newest others (a reuse touches its folder) and live staging folders.
 */
async function pruneBuilds(root: string, keep: string) {
    const inUse = await linkedBuilds(join(root, '..', '..'))
    inUse.add(await realpath(keep))
    const finished: { dir: string; mtime: number }[] = []
    for (const entry of await readdir(root, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue
        const dir = join(root, entry.name)
        const pid = Number(/\.building-(\d+)$/.exec(entry.name)?.[1] ?? 0)
        if (pid) {
            if (!processAlive(pid))
                await rm(dir, { recursive: true, force: true })
            continue
        }
        if (!inUse.has(await realpath(dir)))
            finished.push({ dir, mtime: (await stat(dir)).mtimeMs })
    }
    finished.sort((a, b) => b.mtime - a.mtime)
    for (const { dir } of finished.slice(KEEP_BUILDS)) {
        await rm(dir, { recursive: true, force: true })
        await rm(`${dir}.json`, { force: true })
    }
}

/**
 * Points `<home>/extension` at a cached build with one rename, replacing the
 * folder older harness versions built in place.
 */
export async function linkNamespaceExtension(home: string, buildDir: string) {
    const link = join(home, 'extension')
    const temporary = `${link}.${process.pid}.link`
    await rm(temporary, { force: true })
    await symlink(buildDir, temporary)
    const current = await lstat(link).catch(() => null)
    if (current?.isDirectory()) {
        await rm(link, { recursive: true, force: true })
    }
    await rename(temporary, link)
}

/** The publishable key the namespace's launcher config gives its web app. */
export async function namespacePublishableKey(
    repoRoot: string,
    home: string,
    portOffset: number,
): Promise<string> {
    const { localDevelopmentEnvironment } = (await import(
        pathToFileURL(resolve(repoRoot, 'server/launcher/config.mjs')).href
    )) as {
        localDevelopmentEnvironment: (options: {
            homeDir: string
            portOffset: number
        }) => Promise<Record<string, string>>
    }
    const env = await localDevelopmentEnvironment({ homeDir: home, portOffset })
    const key = env.VITE_MEMEX_PUBLISHABLE_KEY?.trim()
    if (!key) {
        throw new Error(`No publishable key in ${home}/.env`)
    }
    return key
}

/** Records which source a cached build came from, beside it. */
export async function writeBuildRecord(
    dir: string,
    record: Record<string, unknown>,
) {
    await writeFile(`${dir}.json`, `${JSON.stringify(record, null, 4)}\n`)
}
