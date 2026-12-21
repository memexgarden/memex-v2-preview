// Runs the child commands of `pnpm run ui:evidence` and builds its base.
import { type ChildProcess, spawn } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, rmSync } from 'node:fs'
import { utimes } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import {
    ensureExtensionBuild,
    extensionBuildEnvFiles,
    extensionBuildHash,
    writeBuildRecord,
} from '../testing/e2e/extension/build-cache.ts'

const root = fileURLToPath(new URL('..', import.meta.url))
export const log = (line: string) =>
    process.stdout.write(`[ui-evidence] ${line}\n`)

const children = new Set<ChildProcess>()

export function run(
    command: string,
    args: string[],
    options: {
        cwd?: string
        env?: Record<string, string>
        prefix?: string
    } = {},
): Promise<number> {
    const child = spawn(command, args, {
        cwd: options.cwd ?? root,
        stdio: options.prefix ? ['ignore', 'pipe', 'pipe'] : 'inherit',
        // Its own process group, so a cancel reaches what pnpm starts.
        detached: true,
        env: { ...process.env, ...options.env },
    })
    children.add(child)
    if (options.prefix) {
        for (const [stream, out] of [
            [child.stdout, process.stdout],
            [child.stderr, process.stderr],
        ] as const) {
            createInterface({ input: stream! }).on('line', (line) =>
                out.write(`[${options.prefix}] ${line}\n`),
            )
        }
    }
    return new Promise((resolve, reject) => {
        child.on('error', reject)
        child.on('exit', (code, signal) => {
            children.delete(child)
            resolve(code ?? (signal ? 1 : 0))
        })
    })
}

export async function mustRun(
    command: string,
    args: string[],
    options: { cwd?: string; env?: Record<string, string> } = {},
) {
    const code = await run(command, args, options)
    if (code !== 0)
        throw new Error(`${command} ${args.join(' ')} exited with ${code}`)
}

let baseExport: string | undefined
// As extension/run.ts: pnpm does not pass a signal on, so each child has its
// own process group and a cancel signals the group, waits for the children,
// then removes the base export (`finally` does not run on a signal).
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.on(signal, () => {
        for (const child of children) {
            try {
                process.kill(-child.pid!, signal)
            } catch {
                // That child has exited already.
            }
        }
        const exit = () => {
            if (baseExport) rmSync(baseExport, { recursive: true, force: true })
            process.exit(130)
        }
        if (children.size === 0) exit()
        for (const child of children)
            child.on('exit', () => children.size || exit())
    })
}

/**
 * The base build: from the cache, or built from an export of the commit's
 * files in a temporary folder (`git archive`, not a second Git worktree).
 */
export async function baseBuild(
    baseCommit: string,
    target: { serverOrigin: string; publishableKey: string },
) {
    const hash = await extensionBuildHash({
        repoRoot: root,
        target,
        treeish: baseCommit,
    })
    const cached = path.join(root, '.cache/e2e/_build/ext', hash)
    if (existsSync(path.join(cached, 'manifest.json'))) {
        // Not ensureExtensionBuild: if a concurrent prune removed the folder
        // meanwhile, that would build this checkout under the base's hash.
        const now = new Date()
        await utimes(cached, now, now)
        log(`base: reusing extension build ${hash} (${cached})`)
        return { dir: cached, reused: true, seconds: 0 }
    }
    const exportDir = path.join(
        os.tmpdir(),
        `ui-evidence-${baseCommit.slice(0, 10)}-${process.pid}`,
    )
    log(
        `base: ${baseCommit.slice(0, 10)} is not built yet; exporting it to ${exportDir}`,
    )
    baseExport = exportDir
    try {
        mkdirSync(exportDir, { recursive: true })
        await mustRun('sh', [
            '-c',
            'git archive --format=tar "$1" | tar -x -C "$2"',
            'sh',
            baseCommit,
            exportDir,
        ])
        // The same Vite env files as the head build, so only the sources differ.
        for (const file of extensionBuildEnvFiles) {
            if (existsSync(path.join(root, file))) {
                copyFileSync(path.join(root, file), path.join(exportDir, file))
            }
        }
        // The export has no .git: its `prepare` would fail on Git hooks.
        await mustRun('pnpm', ['install', '--frozen-lockfile'], {
            cwd: exportDir,
            env: { SKIP_INSTALL_SIMPLE_GIT_HOOKS: '1' },
        })
        const build = await ensureExtensionBuild({
            cacheRepoRoot: root,
            sourceRoot: exportDir,
            hash,
            target,
            log: (line) => log(`base: ${line}`),
            onSpawn: (child) => {
                children.add(child)
                child.on('exit', () => children.delete(child))
            },
        })
        await writeBuildRecord(build.dir, {
            source: 'export',
            head: baseCommit,
            builtAt: new Date().toISOString(),
            seconds: build.seconds,
        })
        return build
    } finally {
        rmSync(exportDir, { recursive: true, force: true })
        baseExport = undefined
    }
}
