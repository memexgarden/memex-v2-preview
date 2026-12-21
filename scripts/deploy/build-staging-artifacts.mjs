import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream, existsSync } from 'node:fs'
import {
    copyFile,
    mkdir,
    readFile,
    readdir,
    rename,
    rm,
    stat,
    writeFile,
} from 'node:fs/promises'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { build as esbuild } from 'esbuild'
import { buildFunctionsComponent } from './build-staging-functions.mjs'
import {
    COMPONENT_NAMES,
    STAGING_ARTIFACT_SCHEMA_VERSION,
    computeStagingStateInputs,
} from './staging-components.mjs'

export { buildFunctionsComponent }

const repoRoot = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../..',
)

async function hashFile(filePath) {
    const hash = createHash('sha256')
    for await (const chunk of createReadStream(filePath)) hash.update(chunk)
    return hash.digest('hex')
}

export async function buildWebComponent(outDir) {
    await rm(outDir, { recursive: true, force: true })
    await mkdir(path.dirname(outDir), { recursive: true })
    execFileSync('pnpm', ['run', 'build:self-hosted:web'], {
        cwd: repoRoot,
        stdio: 'inherit',
        env: {
            ...process.env,
            MEMEX_WEB_OUT_DIR: outDir,
        },
    })
}

export async function buildRuntimeComponent(outDir) {
    const debugBuild = process.env.MEMEX_SELF_HOSTED_DEBUG_BUILD === 'true'
    await rm(outDir, { recursive: true, force: true })
    await mkdir(outDir, { recursive: true })
    await esbuild({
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
            migrate: 'server/scripts/database/migrate.mjs',
        },
        outdir: outDir,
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
        minify: !debugBuild,
        sourcemap: false,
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
    })
}

export async function buildStaticServiceComponent(component, outDir) {
    await rm(outDir, { recursive: true, force: true })
    await mkdir(outDir, { recursive: true })
    if (component === 'auth') {
        const src = path.join(repoRoot, 'server/services/railway/auth')
        for (const entry of await readdir(src, { withFileTypes: true })) {
            if (!entry.isFile()) continue
            const ok =
                entry.name === 'package.json' ||
                (entry.name.endsWith('.mjs') &&
                    !entry.name.endsWith('.test.mjs')) ||
                entry.name.endsWith('.sql')
            if (ok)
                await copyFile(
                    path.join(src, entry.name),
                    path.join(outDir, entry.name),
                )
        }
        return
    }
    if (component === 'storageGateway') {
        const src = path.join(
            repoRoot,
            'server/services/railway/storage-gateway',
        )
        for (const entry of await readdir(src, { withFileTypes: true })) {
            if (!entry.isFile()) continue
            const ok =
                entry.name === 'package.json' ||
                (entry.name.endsWith('.mjs') &&
                    !entry.name.endsWith('.test.mjs'))
            if (ok)
                await copyFile(
                    path.join(src, entry.name),
                    path.join(outDir, entry.name),
                )
        }
        return
    }
    if (component === 'restGateway') {
        const src = path.join(repoRoot, 'server/services/railway/rest-gateway')
        for (const name of ['Caddyfile', 'start.sh']) {
            if (existsSync(path.join(src, name))) {
                await copyFile(path.join(src, name), path.join(outDir, name))
            }
        }
        return
    }
    if (component === 'migrations') {
        const src = path.join(repoRoot, 'server/database/migrations')
        for (const entry of await readdir(src, { withFileTypes: true })) {
            if (entry.isFile() && entry.name.endsWith('.sql')) {
                await copyFile(
                    path.join(src, entry.name),
                    path.join(outDir, entry.name),
                )
            }
        }
        return
    }
    throw new Error(`Unknown static component: ${component}`)
}

export async function buildStagingComponent(component, outDir, options = {}) {
    if (component === 'web') return buildWebComponent(outDir)
    if (component === 'runtime') return buildRuntimeComponent(outDir)
    if (component === 'functions')
        return buildFunctionsComponent(outDir, options)
    return buildStaticServiceComponent(component, outDir)
}

async function main() {
    const { values } = parseArgs({
        args: process.argv.slice(process.argv[2] === '--' ? 3 : 2),
        options: {
            out: { type: 'string' },
            components: { type: 'string' },
            'function-slugs': { type: 'string' },
            'cache-dir': { type: 'string' },
            'print-hashes': { type: 'boolean' },
            package: { type: 'boolean' },
        },
    })

    const inputs = await computeStagingStateInputs({ repoRoot })
    if (values['print-hashes']) {
        process.stdout.write(`${JSON.stringify(inputs, null, 2)}\n`)
        return
    }

    const requested = values.components
        ? values.components
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean)
        : [...COMPONENT_NAMES]
    for (const name of requested) {
        if (!COMPONENT_NAMES.includes(name)) {
            throw new Error(
                `Unknown component "${name}". Valid: ${COMPONENT_NAMES.join(', ')}`,
            )
        }
    }
    const onlySlugs = values['function-slugs']
        ? values['function-slugs']
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean)
        : null
    const outRoot = path.resolve(
        values.out || path.join(repoRoot, '.cache/staging-artifact'),
    )
    const cacheRoot = values['cache-dir']
        ? path.resolve(values['cache-dir'])
        : null

    await mkdir(outRoot, { recursive: true })
    const artifacts = {}

    for (const component of requested) {
        const componentHash = inputs.componentHashes[component]
        const targetDir = path.join(outRoot, component)
        const cacheDir =
            cacheRoot && !(component === 'functions' && onlySlugs)
                ? path.join(cacheRoot, `${component}-${componentHash}`)
                : null

        if (cacheDir && existsSync(path.join(cacheDir, '.complete'))) {
            process.stdout.write(
                `[staging-build] ${component}: reusing cached ${componentHash.slice(0, 12)}\n`,
            )
            await rm(targetDir, { recursive: true, force: true })
            execFileSync('cp', [
                '-a',
                path.join(cacheDir, 'payload'),
                targetDir,
            ])
        } else {
            const started = Date.now()
            process.stdout.write(
                `[staging-build] ${component}: building (${componentHash.slice(0, 12)})...\n`,
            )
            await buildStagingComponent(
                component,
                targetDir,
                component === 'functions' ? { onlySlugs } : {},
            )
            process.stdout.write(
                `[staging-build] ${component}: built in ${((Date.now() - started) / 1000).toFixed(1)}s\n`,
            )
            if (cacheDir) {
                const tmpCache = `${cacheDir}.tmp-${process.pid}`
                await rm(tmpCache, { recursive: true, force: true })
                await mkdir(tmpCache, { recursive: true })
                execFileSync('cp', [
                    '-a',
                    targetDir,
                    path.join(tmpCache, 'payload'),
                ])
                await writeFile(
                    path.join(tmpCache, '.complete'),
                    `${new Date().toISOString()}\n`,
                )
                await rm(cacheDir, { recursive: true, force: true })
                await rename(tmpCache, cacheDir)
            }
        }

        if (values.package) {
            const tarName = `${component}.tar.gz`
            const tarPath = path.join(outRoot, tarName)
            execFileSync('tar', ['-czf', tarPath, '-C', targetDir, '.'], {
                env: { ...process.env, COPYFILE_DISABLE: '1' },
            })
            artifacts[component] = {
                file: tarName,
                sha256: await hashFile(tarPath),
                bytes: (await stat(tarPath)).size,
                hash: componentHash,
            }
            await rm(targetDir, { recursive: true, force: true })
        }
    }

    const manifest = {
        schemaVersion: STAGING_ARTIFACT_SCHEMA_VERSION,
        builtAt: new Date().toISOString(),
        headSha: inputs.headSha,
        revision: inputs.revision,
        infraHash: inputs.infraHash,
        functionsSharedHash: inputs.functionsSharedHash,
        functionSlugHashes: inputs.functionSlugHashes,
        componentHashes: inputs.componentHashes,
        components: requested,
        packaged: Boolean(values.package),
        ...(values.package ? { artifacts } : {}),
    }
    await writeFile(
        path.join(outRoot, 'manifest.json'),
        `${JSON.stringify(manifest, null, 2)}\n`,
    )
    process.stdout.write(
        `[staging-build] Wrote staging artifact manifest to ${path.relative(repoRoot, outRoot)}\n`,
    )
}

if (
    process.argv[1] &&
    path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
    await main()
}
