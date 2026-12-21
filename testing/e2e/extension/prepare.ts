/**
 * Provisions one extension test namespace, once per testing round:
 *
 * 1. Its backend through the shared namespace tool
 *    (`pnpm run e2e:ns up <ns> --port-offset <N>`): a self-hosted instance
 *    whose server serves the web app, `/api/*` and discovery on one origin,
 *    `http://localhost:<3210+N>`.
 * 2. The extension, built for that instance. `.cache/e2e/<ns>/extension`
 *    links to a build in `.cache/e2e/_build/ext/<hash>` (build-cache.ts),
 *    reused when the hash of its sources, env and instance matches. With
 *    --skip-build the namespace's current build stays without hashing.
 * 3. Fresh browser profiles: every `chrome-profile-*` of the namespace (the
 *    shared one and each shard's), kept with E2E_EXTENSION_KEEP_PROFILE=1.
 *
 * Usage: pnpm exec tsx testing/e2e/extension/prepare.ts [--skip-build]
 * Never touches `.cache/native-backend`, the default ports or `dist/client/extension*`.
 */
import { execFileSync, spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import {
    ensureExtensionBuild,
    extensionBuildHash,
    linkNamespaceExtension,
    namespacePublishableKey,
    writeBuildRecord,
} from './build-cache.ts'
import { resolveExtensionNamespace } from './namespace.ts'

const namespace = resolveExtensionNamespace()
const skipBuild = process.argv.includes('--skip-build')

function run(
    command: string,
    args: string[],
    env: Record<string, string> = {},
): Promise<void> {
    process.stdout.write(`[extension-e2e] ${command} ${args.join(' ')}\n`)
    const child = spawn(command, args, {
        cwd: namespace.repoRoot,
        stdio: 'inherit',
        env: { ...process.env, ...env },
    })
    return new Promise((resolvePromise, reject) => {
        child.on('error', reject)
        child.on('exit', (code) =>
            code === 0
                ? resolvePromise()
                : reject(
                      new Error(
                          `${command} ${args.join(' ')} exited with ${code}`,
                      ),
                  ),
        )
    })
}

async function ensureBackend() {
    await run('node', [
        'testing/e2e/scripts/backend-namespace.mjs',
        'up',
        namespace.name,
        '--port-offset',
        String(namespace.portOffset),
        // No extension scenario reads the seeded accounts: each profile signs
        // in with its own account (fixtures.ts), so seeding only costs time.
        '--no-seed',
    ])
    const response = await fetch(
        `${namespace.serverOrigin}/.well-known/mem?schemaVersion=2`,
    )
    const discovery = (await response.json()) as { publicOrigin: string }
    if (discovery.publicOrigin !== namespace.serverOrigin) {
        throw new Error(
            `The namespace server announces ${discovery.publicOrigin}, expected ${namespace.serverOrigin}`,
        )
    }
}

async function prepareExtension() {
    const target = {
        serverOrigin: namespace.serverOrigin,
        publishableKey: await namespacePublishableKey(
            namespace.repoRoot,
            namespace.home,
            namespace.portOffset,
        ),
    }
    const hash = await extensionBuildHash({
        repoRoot: namespace.repoRoot,
        target,
    })
    const build = await ensureExtensionBuild({
        cacheRepoRoot: namespace.repoRoot,
        sourceRoot: namespace.repoRoot,
        hash,
        target,
        log: (line) => process.stdout.write(`[extension-e2e] ${line}\n`),
    })
    if (!build.reused) {
        await writeBuildRecord(build.dir, {
            source: 'checkout',
            head: headCommit(),
            builtAt: new Date().toISOString(),
            seconds: build.seconds,
        })
    }
    await linkNamespaceExtension(namespace.home, build.dir)
}

function headCommit(): string {
    return execFileSync('git', ['rev-parse', 'HEAD'], {
        cwd: namespace.repoRoot,
        encoding: 'utf8',
    }).trim()
}

await ensureBackend()
if (
    !skipBuild ||
    !existsSync(join(namespace.home, 'extension', 'manifest.json'))
) {
    await prepareExtension()
}
if (process.env.E2E_EXTENSION_KEEP_PROFILE !== '1') {
    // Every profile of the namespace: fresh, shared and one per shard, with
    // the account each was signed in with and its sign-in record (fixtures.ts).
    for (const entry of await readdir(namespace.home)) {
        if (entry.startsWith('chrome-profile-')) {
            await rm(join(namespace.home, entry), {
                recursive: true,
                force: true,
            })
        }
    }
}
process.stdout.write(
    `[extension-e2e] namespace ${namespace.name} ready: ${namespace.serverOrigin}, extension ${namespace.extensionDir}\n`,
)
