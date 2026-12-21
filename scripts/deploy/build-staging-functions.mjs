import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
    copyFile,
    mkdir,
    mkdtemp,
    readFile,
    rename,
    rm,
    writeFile,
} from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { build as esbuild } from 'esbuild'
import { compiledEntrypoint } from '../edge-functions/entrypoint.mjs'
import { compileRailwayFunctionSnapshot } from './compile-railway-function-snapshot.mjs'

const repoRoot = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../..',
)

async function readReleaseVersion() {
    const config = JSON.parse(
        await readFile(
            path.join(repoRoot, 'config/release-version.json'),
            'utf8',
        ),
    )
    return config.version ?? '0.0.0-staging'
}

export async function buildFunctionsComponent(
    outDir,
    { onlySlugs = null } = {},
) {
    const debugBuild = process.env.MEMEX_SELF_HOSTED_DEBUG_BUILD === 'true'
    const releaseVersion = await readReleaseVersion()
    const serverRoot = path.join(repoRoot, 'server')
    const functionsRuntimeRoot = path.join(
        repoRoot,
        'server/services/railway/functions',
    )
    const configSource = await readFile(
        path.join(serverRoot, 'functions/functions.json'),
        'utf8',
    )
    const allFunctions = []
    for (const [slug, settings] of Object.entries(
        JSON.parse(configSource).functions ?? {},
    )) {
        if (settings.enabled === false) continue
        if (
            !/^[a-z0-9][a-z0-9-]*$/.test(slug) ||
            (settings.verify_jwt != null &&
                typeof settings.verify_jwt !== 'boolean')
        ) {
            throw new Error(`Invalid function config for ${slug}`)
        }
        allFunctions.push({
            slug,
            verify_jwt: settings.verify_jwt !== false,
            version: releaseVersion,
            entrypoint_path: 'index.js',
        })
    }
    if (!allFunctions.length) {
        throw new Error(
            'No supported functions found in server/functions/functions.json',
        )
    }
    const alwaysOn = new Set(
        JSON.parse(
            await readFile(
                path.join(functionsRuntimeRoot, 'always-on.json'),
                'utf8',
            ),
        ),
    )
    const slugs = new Set(allFunctions.map(({ slug }) => slug))
    for (const slug of alwaysOn) {
        if (!slugs.has(slug)) {
            throw new Error(
                `Always-on function missing from server/functions/functions.json: ${slug}`,
            )
        }
    }
    const alwaysOnFunctions = allFunctions.filter(({ slug }) =>
        alwaysOn.has(slug),
    )
    const serverlessFunctions = allFunctions.filter(
        ({ slug }) => !alwaysOn.has(slug),
    )
    if (!alwaysOnFunctions.length || !serverlessFunctions.length) {
        throw new Error(
            'Functions must populate always-on and serverless tiers',
        )
    }

    const slugFilter =
        Array.isArray(onlySlugs) && onlySlugs.length > 0
            ? new Set(onlySlugs)
            : null
    const targetFunctions = slugFilter
        ? allFunctions.filter(({ slug }) => slugFilter.has(slug))
        : allFunctions
    if (slugFilter && targetFunctions.length !== slugFilter.size) {
        const missing = [...slugFilter].filter((slug) => !slugs.has(slug))
        throw new Error(`Unknown function slug(s): ${missing.join(', ')}`)
    }

    await rm(outDir, { recursive: true, force: true })
    await mkdir(outDir, { recursive: true })

    const snapshotDir = await mkdtemp(
        path.join(os.tmpdir(), 'memex-staging-functions-'),
    )
    try {
        if (targetFunctions.length > 0) {
            execFileSync(
                process.execPath,
                [
                    path.join(
                        repoRoot,
                        'scripts/build-tools/prepare-functions.mjs',
                    ),
                    ...targetFunctions.map(({ slug }) => slug),
                ],
                {
                    cwd: repoRoot,
                    env: { ...process.env, MEMEX_SERVER_ROOT: '' },
                    stdio: 'inherit',
                },
            )
            for (const { slug } of targetFunctions) {
                const destination = path.join(snapshotDir, 'functions', slug)
                await mkdir(destination, { recursive: true })
                await copyFile(
                    path.join(serverRoot, compiledEntrypoint(slug)),
                    path.join(destination, 'index.js'),
                )
            }
            const { dependencies } = await compileRailwayFunctionSnapshot({
                snapshotDir,
                stageDir: outDir,
                functions: targetFunctions,
                writeLockfile: false,
            })
            const runtimeDepsPackage = JSON.parse(
                await readFile(
                    path.join(
                        repoRoot,
                        'client/touchpoints/self-hosting/runtime-dependencies/package.json',
                    ),
                    'utf8',
                ),
            )
            const installedRuntimeDeps = new Set(
                Object.keys(runtimeDepsPackage.dependencies ?? {}),
            )
            const missingRuntimeDeps = Object.keys(dependencies).filter(
                (name) => !installedRuntimeDeps.has(name),
            )
            if (missingRuntimeDeps.length) {
                throw new Error(
                    `Compiled functions require dependencies missing from self-hosting runtime-dependencies: ${missingRuntimeDeps.join(', ')}`,
                )
            }
            for (const { slug, verify_jwt } of targetFunctions) {
                if (!verify_jwt) continue
                const directory = path.join(outDir, 'functions', slug)
                const entry = path.join(directory, 'index.mjs')
                await rename(entry, path.join(directory, 'handler.mjs'))
                await writeFile(
                    entry,
                    [
                        'export async function handleProtectedRequest(request, verifyRequest) {',
                        '    const rejection = await verifyRequest(request)',
                        '    if (rejection) return rejection',
                        "    const { default: handler } = await import('./handler.mjs')",
                        '    return handler(request)',
                        '}',
                        '',
                    ].join('\n'),
                )
            }
        }

        if (!slugFilter) {
            await esbuild({
                absWorkingDir: repoRoot,
                entryPoints: [path.join(functionsRuntimeRoot, 'server.mjs')],
                outfile: path.join(outDir, 'server.mjs'),
                bundle: true,
                format: 'esm',
                platform: 'node',
                target: 'node24',
                alias: {
                    '@app/common': path.join(repoRoot, 'common/src'),
                },
                minify: !debugBuild,
                sourcemap: false,
                legalComments: 'none',
            })
        }

        const snapshot = createHash('sha256')
            .update(
                JSON.stringify(
                    allFunctions
                        .map(({ slug, version, verify_jwt }) => [
                            slug,
                            version,
                            verify_jwt,
                        ])
                        .sort(),
                ),
            )
            .digest('hex')
        const serializeManifest = (tier, tierFunctions) =>
            `${JSON.stringify(
                {
                    tier,
                    snapshot,
                    functions: tierFunctions.map(
                        ({ slug, version, verify_jwt }) => ({
                            slug,
                            version,
                            verify_jwt,
                        }),
                    ),
                },
                null,
                2,
            )}\n`

        await mkdir(path.join(outDir, 'always-on'), { recursive: true })
        await mkdir(path.join(outDir, 'serverless'), { recursive: true })
        await writeFile(
            path.join(outDir, 'always-on/manifest.json'),
            serializeManifest('always-on', alwaysOnFunctions),
        )
        await writeFile(
            path.join(outDir, 'serverless/manifest.json'),
            serializeManifest('serverless', serverlessFunctions),
        )
        await writeFile(
            path.join(outDir, 'manifest.json'),
            serializeManifest('self-hosted', allFunctions),
        )
    } finally {
        await rm(snapshotDir, { recursive: true, force: true })
    }
}
