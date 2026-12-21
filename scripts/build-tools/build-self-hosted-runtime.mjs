import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
    copyFile,
    cp,
    mkdir,
    mkdtemp,
    readFile,
    readdir,
    rename,
    rm,
    writeFile,
} from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { build, context } from 'esbuild'
import JavaScriptObfuscator from 'javascript-obfuscator'
import { compileRailwayFunctionSnapshot } from '../deploy/compile-railway-function-snapshot.mjs'
import { compiledEntrypoint } from '../edge-functions/entrypoint.mjs'

const repoRoot = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../..',
)
const developmentBuild = process.argv.includes('--development')
const watchBuild = process.argv.includes('--watch')
const includeDevFunctions = process.argv.includes('--functions')
const functionsOnly = process.argv.includes('--functions-only')
if (watchBuild && !developmentBuild) {
    throw new Error('--watch requires --development')
}
if ((includeDevFunctions || functionsOnly) && !developmentBuild) {
    throw new Error('--functions and --functions-only require --development')
}
// E2E namespaces build into their own folder, never the development output.
const outputDirectory = path.resolve(
    process.env.MEMEX_SELF_HOSTED_RUNTIME_OUT_DIR?.trim() ||
        path.join(repoRoot, 'dist/server/self-hosted'),
)
const runtimeDirectory = path.join(outputDirectory, 'runtime')
const releaseConfig = developmentBuild
    ? null
    : JSON.parse(
          await readFile(
              path.join(repoRoot, 'config/release-version.json'),
              'utf8',
          ),
      )
const releaseVersion = releaseConfig?.version ?? '0.0.0-dev'
const debugBuild = process.env.MEMEX_SELF_HOSTED_DEBUG_BUILD === 'true'
const obfuscationEnabled =
    !developmentBuild &&
    !debugBuild &&
    process.env.MEMEX_SELF_HOSTED_OBFUSCATE === 'true'

if (!developmentBuild) {
    execFileSync(process.execPath, [
        path.join(
            repoRoot,
            'scripts/build-tools/generate-self-hosted-function-options.mjs',
        ),
    ])
}

if (!developmentBuild) {
    await rm(outputDirectory, { recursive: true, force: true })
} else {
    await rm(path.join(outputDirectory, 'build.json'), { force: true })
}
await mkdir(runtimeDirectory, { recursive: true })

const buildOptions = {
    absWorkingDir: repoRoot,
    entryPoints: {
        server: 'server/src/runtime/self-hosted/index.ts',
        'core-error-handler':
            'server/src/runtime/core/process-error-handler.ts',
        'core-idle-waker': 'server/src/runtime/core/idle-waker.ts',
        workers: 'server/src/runtime/background-workers/index.ts',
        'pdf-document-renderer':
            'server/src/runtime/background-workers/pdf-document-renderer.ts',
        'provider-runtime':
            'server/services/railway/provider-runtime/src/server.ts',
        ...(!developmentBuild && {
            migrate: 'server/scripts/database/migrate.mjs',
        }),
    },
    outdir: runtimeDirectory,
    entryNames: '[name]',
    chunkNames: 'chunks/[hash]',
    assetNames: 'assets/[hash]',
    bundle: true,
    splitting: true,
    format: 'esm',
    platform: 'node',
    target: 'node24',
    alias: {
        '@app/common': path.join(repoRoot, 'common/src'),
    },
    packages: 'external',
    tsconfig: path.join(repoRoot, 'server/tsconfig.json'),
    minify: !developmentBuild && !debugBuild,
    sourcemap: developmentBuild,
    legalComments: 'none',
    treeShaking: true,
    logLevel: 'info',
    plugins: [
        {
            name: 'configure-worker-renderer-entrypoint',
            setup(buildContext) {
                buildContext.onLoad(
                    {
                        filter: /[\\/]runtime[\\/]background-workers[\\/]index\.ts$/,
                    },
                    async (args) => {
                        const source = await readFile(args.path, 'utf8')
                        const configuration = [
                            "import { fileURLToPath as memexRuntimeFileURLToPath } from 'node:url';",
                            "process.env.MEMEX_PDF_RENDERER_ENTRY_PATH ??= memexRuntimeFileURLToPath(new URL('./pdf-document-renderer.js', import.meta.url));",
                            'process.env.MEMEX_BACKEND_REPO_ROOT ??= process.cwd();',
                        ].join('\n')
                        return {
                            contents: `${configuration}\n${source}`,
                            loader: 'ts',
                            resolveDir: path.dirname(args.path),
                        }
                    },
                )
            },
        },
    ],
}

if (watchBuild) {
    const watchContext = await context(buildOptions)
    await watchContext.watch()
    for (const signal of ['SIGINT', 'SIGTERM']) {
        process.once(signal, async () => {
            await watchContext.dispose()
            process.exit(0)
        })
    }
} else if (!functionsOnly) {
    await build(buildOptions)
}

async function collectJavaScriptFiles(directory) {
    const entries = await readdir(directory, { withFileTypes: true })
    const files = await Promise.all(
        entries.map(async (entry) => {
            const entryPath = path.join(directory, entry.name)
            if (entry.isDirectory()) return collectJavaScriptFiles(entryPath)
            return entry.isFile() && entry.name.endsWith('.js')
                ? [entryPath]
                : []
        }),
    )
    return files.flat().sort()
}

async function obfuscateJavaScriptDirectory(directory, target, seedLabel) {
    const isBrowserTarget = target === 'browser'
    const seed = Number.parseInt(
        createHash('sha256')
            .update(`memex-self-hosted:${releaseConfig.version}:${seedLabel}`)
            .digest('hex')
            .slice(0, 8),
        16,
    )
    for (const filePath of await collectJavaScriptFiles(directory)) {
        const source = await readFile(filePath, 'utf8')
        const options = {
            target,
            seed,
            compact: true,
            identifierNamesGenerator: 'hexadecimal',
            identifiersPrefix: `_${createHash('sha256')
                .update(path.relative(directory, filePath))
                .digest('hex')
                .slice(0, 8)}`,
            renameGlobals: false,
            renameProperties: false,
            stringArray: true,
            stringArrayEncoding: isBrowserTarget ? [] : ['base64'],
            stringArrayRotate: true,
            stringArrayShuffle: true,
            stringArrayThreshold: isBrowserTarget ? 0.1 : 0.75,
            splitStrings: !isBrowserTarget,
            splitStringsChunkLength: 12,
            controlFlowFlattening: false,
            deadCodeInjection: false,
            selfDefending: false,
            sourceMap: false,
        }
        let result
        try {
            result = JavaScriptObfuscator.obfuscate(source, options)
        } catch (error) {
            if (!(error instanceof URIError)) {
                throw new Error(
                    `Could not obfuscate ${path.relative(repoRoot, filePath)}`,
                    { cause: error },
                )
            }
            result = JavaScriptObfuscator.obfuscate(source, {
                ...options,
                stringArrayEncoding: [],
            })
        }
        await writeFile(filePath, result.getObfuscatedCode())
    }
}

async function buildFunctionsRuntime(stageDir) {
    const serverRoot = path.join(repoRoot, 'server')
    const functionsRuntimeRoot = path.join(
        repoRoot,
        'server/services/railway/functions',
    )
    const configSource = await readFile(
        path.join(serverRoot, 'functions/functions.json'),
        'utf8',
    )
    const functions = []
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
        functions.push({
            slug,
            verify_jwt: settings.verify_jwt !== false,
            version: releaseVersion,
            entrypoint_path: 'index.js',
        })
    }
    if (!functions.length) {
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
    const slugs = new Set(functions.map(({ slug }) => slug))
    for (const slug of alwaysOn) {
        if (!slugs.has(slug)) {
            throw new Error(
                `Always-on function missing from server/functions/functions.json: ${slug}`,
            )
        }
    }
    const alwaysOnFunctions = functions.filter(({ slug }) => alwaysOn.has(slug))
    const serverlessFunctions = functions.filter(
        ({ slug }) => !alwaysOn.has(slug),
    )
    if (!alwaysOnFunctions.length) {
        throw new Error('No functions assigned to always-on tier')
    }
    if (!serverlessFunctions.length) {
        throw new Error('No functions assigned to serverless tier')
    }

    execFileSync(
        process.execPath,
        [
            path.join(repoRoot, 'scripts/build-tools/prepare-functions.mjs'),
            ...functions.map(({ slug }) => slug),
        ],
        {
            cwd: repoRoot,
            env: { ...process.env, MEMEX_SERVER_ROOT: '' },
            stdio: 'inherit',
        },
    )

    const snapshotDir = await mkdtemp(
        path.join(os.tmpdir(), 'memex-self-hosted-functions-'),
    )
    try {
        for (const { slug } of functions) {
            const destination = path.join(snapshotDir, 'functions', slug)
            await mkdir(destination, { recursive: true })
            await copyFile(
                path.join(serverRoot, compiledEntrypoint(slug)),
                path.join(destination, 'index.js'),
            )
        }

        const { dependencies } = await compileRailwayFunctionSnapshot({
            snapshotDir,
            stageDir,
            functions,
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
                `Compiled self-hosted functions require dependencies missing from client/touchpoints/self-hosting/runtime-dependencies/package.json: ${missingRuntimeDeps.join(', ')}`,
            )
        }

        const protectedFunctions = functions.filter(
            ({ verify_jwt }) => verify_jwt,
        )
        if (protectedFunctions.length) {
            for (const { slug } of protectedFunctions) {
                const directory = path.join(stageDir, 'functions', slug)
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

        await build({
            absWorkingDir: repoRoot,
            entryPoints: [path.join(functionsRuntimeRoot, 'server.mjs')],
            outfile: path.join(stageDir, 'server.mjs'),
            bundle: true,
            format: 'esm',
            platform: 'node',
            target: 'node24',
            alias: {
                '@app/common': path.join(repoRoot, 'common/src'),
            },
            minify: !developmentBuild && !debugBuild,
            sourcemap: developmentBuild,
            legalComments: 'none',
        })

        const snapshot = createHash('sha256')
            .update(
                JSON.stringify(
                    functions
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

        await mkdir(path.join(stageDir, 'always-on'), { recursive: true })
        await mkdir(path.join(stageDir, 'serverless'), { recursive: true })
        await writeFile(
            path.join(stageDir, 'always-on/manifest.json'),
            serializeManifest('always-on', alwaysOnFunctions),
        )
        await writeFile(
            path.join(stageDir, 'serverless/manifest.json'),
            serializeManifest('serverless', serverlessFunctions),
        )
        await writeFile(
            path.join(stageDir, 'manifest.json'),
            serializeManifest('self-hosted', functions),
        )
    } finally {
        await rm(snapshotDir, { recursive: true, force: true })
    }
}

async function syncDirectoryInPlace(sourceDir, targetDir) {
    await mkdir(targetDir, { recursive: true })
    const [sourceEntries, targetEntries] = await Promise.all([
        readdir(sourceDir, { withFileTypes: true }),
        readdir(targetDir, { withFileTypes: true }),
    ])
    const sourceNames = new Set(sourceEntries.map((entry) => entry.name))
    for (const entry of targetEntries) {
        if (!sourceNames.has(entry.name)) {
            await rm(path.join(targetDir, entry.name), {
                recursive: true,
                force: true,
            })
        }
    }
    // Write manifest.json last so nodemon restarts after all handlers are in place.
    const ordered = [
        ...sourceEntries.filter((entry) => entry.name !== 'manifest.json'),
        ...sourceEntries.filter((entry) => entry.name === 'manifest.json'),
    ]
    for (const entry of ordered) {
        const sourcePath = path.join(sourceDir, entry.name)
        const targetPath = path.join(targetDir, entry.name)
        if (entry.isDirectory()) {
            await syncDirectoryInPlace(sourcePath, targetPath)
        } else {
            await copyFile(sourcePath, targetPath)
        }
    }
}

async function syncLocalAuthSources(targetDir) {
    const authSourceDir = path.join(repoRoot, 'server/services/railway/auth')
    const stagedDir = await mkdtemp(
        path.join(os.tmpdir(), 'memex-local-auth-sources-'),
    )
    try {
        const entries = await readdir(authSourceDir, { withFileTypes: true })
        for (const entry of entries) {
            if (!entry.isFile()) continue
            const isRuntimeFile =
                entry.name === 'package.json' ||
                (entry.name.endsWith('.mjs') &&
                    !entry.name.endsWith('.test.mjs')) ||
                entry.name.endsWith('.sql')
            if (!isRuntimeFile) continue
            await copyFile(
                path.join(authSourceDir, entry.name),
                path.join(stagedDir, entry.name),
            )
        }
        await syncDirectoryInPlace(stagedDir, targetDir)
    } finally {
        await rm(stagedDir, { recursive: true, force: true })
    }
}

if (developmentBuild && !watchBuild) {
    if (!functionsOnly) {
        await syncLocalAuthSources(path.join(outputDirectory, 'auth'))
    }
    if (includeDevFunctions || functionsOnly) {
        const stagedFunctionsDir = await mkdtemp(
            path.join(os.tmpdir(), 'memex-local-functions-stage-'),
        )
        try {
            await buildFunctionsRuntime(stagedFunctionsDir)
            await syncDirectoryInPlace(
                stagedFunctionsDir,
                path.join(outputDirectory, 'functions'),
            )
        } finally {
            await rm(stagedFunctionsDir, { recursive: true, force: true })
        }
    }
}

if (!developmentBuild) {
    if (obfuscationEnabled) {
        await obfuscateJavaScriptDirectory(runtimeDirectory, 'node', 'runtime')
    }

    await buildFunctionsRuntime(path.join(outputDirectory, 'functions'))

    await syncLocalAuthSources(path.join(outputDirectory, 'auth'))

    const storageGatewaySourceDir = path.join(
        repoRoot,
        'server/services/railway/storage-gateway',
    )
    const storageGatewayDirectory = path.join(
        outputDirectory,
        'storage-gateway',
    )
    await mkdir(storageGatewayDirectory, { recursive: true })
    for (const entry of await readdir(storageGatewaySourceDir, {
        withFileTypes: true,
    })) {
        if (!entry.isFile()) continue
        const isRuntimeFile =
            entry.name === 'package.json' ||
            (entry.name.endsWith('.mjs') && !entry.name.endsWith('.test.mjs'))
        if (!isRuntimeFile) continue
        await copyFile(
            path.join(storageGatewaySourceDir, entry.name),
            path.join(storageGatewayDirectory, entry.name),
        )
    }

    // Stage the native launcher and its pinned program manifest so the
    // self-hosted release tarball is self-contained without Docker images.
    const launcherSourceDir = path.join(repoRoot, 'server/launcher')
    const launcherOutputDir = path.join(outputDirectory, 'launcher')
    await mkdir(launcherOutputDir, { recursive: true })
    for (const entry of await readdir(launcherSourceDir, {
        withFileTypes: true,
    })) {
        if (!entry.isFile()) continue
        if (
            entry.name.endsWith('.test.mjs') ||
            entry.name.endsWith('.test.js')
        ) {
            continue
        }
        if (
            entry.name.endsWith('.mjs') ||
            entry.name.endsWith('.sh') ||
            entry.name === 'manifest.json' ||
            entry.name === 'performance-profiles.json'
        ) {
            await copyFile(
                path.join(launcherSourceDir, entry.name),
                path.join(launcherOutputDir, entry.name),
            )
        }
    }
    const launcherManifestRaw = await readFile(
        path.join(launcherSourceDir, 'manifest.json'),
        'utf8',
    )
    const launcherManifest = JSON.parse(launcherManifestRaw)
    const launcherManifestSha256 = createHash('sha256')
        .update(launcherManifestRaw)
        .digest('hex')

    await cp(
        path.join(repoRoot, 'server/database/migrations'),
        path.join(outputDirectory, 'migrations'),
        { recursive: true },
    )
    const webDirectory = path.join(outputDirectory, 'web')
    await cp(path.join(repoRoot, 'dist/client/web-self-hosted'), webDirectory, {
        recursive: true,
    })
    if (obfuscationEnabled) {
        await obfuscateJavaScriptDirectory(webDirectory, 'browser', 'web')
    }
    await writeFile(
        path.join(outputDirectory, 'build.json'),
        `${JSON.stringify(
            {
                version: releaseConfig.version,
                protocolVersion: 1,
                runtime: 'native',
                builtAt: new Date().toISOString(),
                sourceMapsIncluded: false,
                minified: !debugBuild,
                obfuscated: obfuscationEnabled,
                webObfuscated: obfuscationEnabled,
                obfuscator: obfuscationEnabled
                    ? 'javascript-obfuscator@5.4.3'
                    : null,
                launcher: {
                    manifestVersion: launcherManifest.version ?? 1,
                    manifestSha256: launcherManifestSha256,
                    programs: Object.keys(launcherManifest.programs ?? {}),
                },
            },
            null,
            2,
        )}\n`,
    )
}
