import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

// What each part's build reads. A change to any of these (tracked, modified or
// untracked, not git-ignored), the listed git-ignored env files, the listed
// environment variables or the Node version rebuilds the part.
export const buildParts = {
    runtime: {
        title: 'runtime and function bundles',
        paths: [
            'server',
            // The launcher runs from the repository (a change needs down +
            // up, not a build); migrations run on prepare.
            ':(exclude)server/launcher',
            ':(exclude)server/database',
            ':(exclude)server/docs',
            'common',
            'scripts/build-tools',
            'scripts/deploy',
            'scripts/edge-functions',
            'client/touchpoints/self-hosting/runtime-dependencies',
            'config',
            'patches',
            'package.json',
            'pnpm-lock.yaml',
            'pnpm-workspace.yaml',
        ],
        ignoredFiles: [],
        envNames: [
            'NODE_ENV',
            'NODE_OPTIONS',
            'MEMEX_SELF_HOSTED_DEBUG_BUILD',
            'MEMEX_SELF_HOSTED_OBFUSCATE',
        ],
        envPrefixes: [],
    },
    web: {
        title: 'self-hosted web app',
        paths: [
            'client',
            ':(exclude)client/touchpoints/mobile',
            'common',
            'scripts/build-tools',
            'scripts/checks/run-shared-check.mjs',
            'config',
            'patches',
            'package.json',
            'pnpm-lock.yaml',
            'pnpm-workspace.yaml',
        ],
        // Vite loads these from client/ (client/build-config/context.ts).
        ignoredFiles: [
            'client/.env',
            'client/.env.local',
            'client/.env.production',
            'client/.env.production.local',
        ],
        envNames: [
            'NODE_ENV',
            'NODE_OPTIONS',
            'CI',
            'INCLUDE_OPTIONS',
            'FULL_BUNDLE_CONTENT_SCRIPT',
            'MEMEX_API_URL',
            'MEMEX_PUBLIC_ORIGIN',
            'MEMEX_INCLUDE_TEST_IDS',
            'MEMEX_LOCAL_RUNTIME_BUILD',
        ],
        envPrefixes: ['VITE_'],
    },
}

export interface BuildInputs {
    /** Repository whose files the build reads. */
    repoRoot: string
    /** Hashed first, so a new build command or layout rebuilds everything. */
    prefix: string
    /** Git pathspecs of what the build reads. */
    paths: readonly string[]
    /** Git-ignored files the build reads (Vite env files), from `ignoredFilesRoot`. */
    ignoredFiles?: readonly string[]
    /** Where the ignored files are read; default `repoRoot`. */
    ignoredFilesRoot?: string
    envNames?: readonly string[]
    envPrefixes?: readonly string[]
    env?: NodeJS.ProcessEnv
    /**
     * Hash a commit instead of the checkout: its tree goes through a
     * temporary index, so no worktree is needed. A clean checkout of that
     * commit hashes the same.
     */
    treeish?: string
    /** Values the build embeds that no file or variable above holds. */
    extra?: readonly (readonly [string, string])[]
}

const testFileExcludes = [
    ':(exclude,glob)**/*.test.*',
    ':(exclude,glob)**/*.spec.*',
    ':(exclude,glob)**/*.e2e.ts',
    ':(exclude,glob)**/vitest.config.*',
    ':(exclude,glob)**/*.log',
]

async function git(
    repoRoot: string,
    args: string[],
    env: NodeJS.ProcessEnv = process.env,
): Promise<string> {
    const { stdout } = await execFileAsync('git', args, {
        cwd: repoRoot,
        env,
        maxBuffer: 256 * 1024 * 1024,
    })
    return stdout
}

/**
 * Hashes what a build reads: the staged blob ids of its tracked files, the
 * contents of its modified and untracked files, the listed git-ignored files
 * and environment variables, and the Node version through `prefix`. Test
 * files do not count. Values are only hashed, never printed.
 */
export async function buildInputHash(inputs: BuildInputs): Promise<string> {
    const env = inputs.env ?? process.env
    const pathspecs = ['--', ...inputs.paths, ...testFileExcludes]
    const hash = createHash('sha256')
    hash.update(inputs.prefix)
    if (inputs.treeish) {
        const indexDir = await mkdtemp(path.join(os.tmpdir(), 'e2e-hash-'))
        try {
            const indexEnv = {
                ...process.env,
                GIT_INDEX_FILE: path.join(indexDir, 'index'),
            }
            await git(inputs.repoRoot, ['read-tree', inputs.treeish], indexEnv)
            hash.update(
                await git(
                    inputs.repoRoot,
                    ['ls-files', '-s', '-z', ...pathspecs],
                    indexEnv,
                ),
            )
        } finally {
            await rm(indexDir, { recursive: true, force: true })
        }
    } else {
        hash.update(
            await git(inputs.repoRoot, ['ls-files', '-s', '-z', ...pathspecs]),
        )
        const changed = (
            await git(inputs.repoRoot, [
                'ls-files',
                '-m',
                '-o',
                '--exclude-standard',
                '-z',
                ...pathspecs,
            ])
        )
            .split('\0')
            .filter(Boolean)
        for (const file of [...new Set(changed)].sort()) {
            hash.update(`\0file ${file}\0`)
            const full = path.join(inputs.repoRoot, file)
            hash.update(existsSync(full) ? await readFile(full) : 'deleted')
        }
    }
    const ignoredFilesRoot = inputs.ignoredFilesRoot ?? inputs.repoRoot
    for (const file of inputs.ignoredFiles ?? []) {
        const full = path.join(ignoredFilesRoot, file)
        hash.update(`\0ignored ${file}\0`)
        if (existsSync(full)) hash.update(await readFile(full))
    }
    const envNames = Object.keys(env)
        .filter(
            (envName) =>
                (inputs.envNames ?? []).includes(envName) ||
                (inputs.envPrefixes ?? []).some((prefix) =>
                    envName.startsWith(prefix),
                ),
        )
        .sort()
    for (const envName of envNames) {
        hash.update(`\0env ${envName}=${env[envName]}`)
    }
    for (const [name, value] of inputs.extra ?? []) {
        hash.update(`\0extra ${name}=${value}`)
    }
    return hash.digest('hex').slice(0, 16)
}
