// Builds the self-hosted release bundle that the bench machine installs: the
// same bundle a self-hoster downloads, from the current checkout.
import { createHash, generateKeyPairSync } from 'node:crypto'
import { existsSync } from 'node:fs'
import { readFile, readdir, writeFile } from 'node:fs/promises'
import path from 'node:path'

async function hashTree(root) {
    const hash = createHash('sha256')
    const walk = async (dir) => {
        const entries = await readdir(dir, { withFileTypes: true })
        entries.sort((a, b) => a.name.localeCompare(b.name))
        for (const entry of entries) {
            const full = path.join(dir, entry.name)
            if (entry.isDirectory()) {
                await walk(full)
            } else if (entry.isFile()) {
                hash.update(path.relative(root, full))
                hash.update(await readFile(full))
            }
        }
    }
    await walk(root)
    return hash.digest('hex').slice(0, 16)
}

// The bench never takes updates, so its release key only has to exist.
async function ensureReleaseKey(benchHome) {
    const keyFile = path.join(benchHome, 'release-public-key.pem')
    if (!existsSync(keyFile)) {
        const { publicKey } = generateKeyPairSync('ed25519')
        await writeFile(
            keyFile,
            publicKey.export({ type: 'spki', format: 'pem' }),
            { mode: 0o600 },
        )
    }
    return keyFile
}

export async function buildBenchBundle({ repoRoot, benchHome, rebuild, run, log }) {
    const builtRuntime = path.join(repoRoot, 'dist/server/self-hosted/build.json')
    if (rebuild || !existsSync(builtRuntime)) {
        log('Building the self-hosted runtime and web app...')
        await run('pnpm', ['run', 'build:self-hosted'], {
            inherit: true,
            cwd: repoRoot,
        })
    }
    const { version } = JSON.parse(
        await readFile(path.join(repoRoot, 'config/release-version.json'), 'utf8'),
    )
    const outDir = path.join(benchHome, 'bundle')
    log('Building the release bundle...')
    await run(
        process.execPath,
        [path.join(repoRoot, 'scripts/build-tools/build-self-hosting-bundle.mjs')],
        {
            cwd: repoRoot,
            env: {
                MEMEX_SELF_HOSTED_BUNDLE_OUT: outDir,
                MEMEX_MIN_EXTENSION_VERSION: '2026.8.8',
                MEMEX_MAX_EXTENSION_VERSION: '9999.12.31',
                MEMEX_RECOMMENDED_EXTENSION_VERSION: version,
                MEMEX_SCHEMA_VERSION: '0',
                MEMEX_RELEASE_MANIFEST_URL:
                    'https://releases.memex.garden/self-hosted/stable.json',
                MEMEX_RELEASE_KEY_ID: 'memex-bench',
                MEMEX_RELEASE_PUBLIC_KEY_FILE: await ensureReleaseKey(benchHome),
            },
        },
    )
    return { bundleDir: outDir, releaseId: `bench-${await hashTree(outDir)}` }
}
