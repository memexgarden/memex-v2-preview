import { readFile, readdir, mkdir, writeFile, rename } from 'node:fs/promises'
import path from 'node:path'
import process from 'node:process'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { EdgeDependencyCompiler } from '../edge-functions/dependency-compiler.mjs'
import { compiledEntrypoint } from '../edge-functions/entrypoint.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const require = createRequire(import.meta.url)
const serverRequire = createRequire(path.join(root, 'server/package.json'))
const databaseClientPackage = `npm:@supabase/supabase-js@${serverRequire('@supabase/supabase-js/package.json').version}`
const configuredServerRoot = process.env.MEMEX_SERVER_ROOT?.trim()
const serverRoot = configuredServerRoot
    ? resolveInsideRepository(configuredServerRoot)
    : path.join(root, 'server')
const functionsRoot = path.join(serverRoot, 'functions')
const requested = process.argv.slice(2).filter((arg) => !arg.startsWith('--'))
const local = process.argv.includes('--local')
const analyzeOnly = process.argv.includes('--analyze')
const compare = process.argv.includes('--compare')

function resolveInsideRepository(value) {
    const resolved = path.resolve(root, value)
    const relative = path.relative(root, resolved)
    if (
        !relative ||
        relative.startsWith(`..${path.sep}`) ||
        path.isAbsolute(relative)
    ) {
        throw new Error(
            'MEMEX_SERVER_ROOT must resolve inside the repository',
        )
    }
    return resolved
}
const directoryEntries = await readdir(functionsRoot, { withFileTypes: true })
const entries = []
for (const directory of directoryEntries) {
    if (!directory.isDirectory() || directory.name.startsWith('_')) continue
    const entry = path.join(functionsRoot, directory.name, 'index.ts')
    try {
        await readFile(entry, 'utf8')
        entries.push(entry)
    } catch (error) {
        if (error.code !== 'ENOENT') throw error
    }
}
entries.sort()
// Fail closed for new functions: every deployable entrypoint must be listed in
// server/functions/functions.json, which decides what the runtimes serve.
const { functions: configuredFunctions } = JSON.parse(
    await readFile(path.join(functionsRoot, 'functions.json'), 'utf8'),
)
for (const entry of entries) {
    const name = path.basename(path.dirname(entry))
    if (!Object.hasOwn(configuredFunctions, name))
        throw new Error(
            `Add "${name}" to server/functions/functions.json before building.`,
        )
}
for (const name of requested) {
    if (!entries.some((entry) => path.basename(path.dirname(entry)) === name))
        throw new Error(`Unknown cloud function: ${name}`)
}
const compiler = new EdgeDependencyCompiler({ root, functionsRoot, entries })
const globalImportMap = JSON.parse(
    await readFile(path.join(functionsRoot, 'deno.json'), 'utf8'),
).imports
const summaries = []
// esbuild compiles in its own process, so several functions compile at once.
const compileConcurrency = 8
async function compileEntry(entry) {
    const name = path.basename(path.dirname(entry))
    const profile = compiler.analyze(entry)
    let importMap = globalImportMap
    try {
        const local = JSON.parse(
            await readFile(path.join(path.dirname(entry), 'deno.json'), 'utf8'),
        )
        importMap = { ...globalImportMap, ...local.imports }
    } catch (error) {
        if (error.code !== 'ENOENT') throw error
    }
    let specialize = true
    const options = {
        absWorkingDir: root,
        entryPoints: [entry],
        outfile: path.join(serverRoot, compiledEntrypoint(name, local)),
        write: false,
        bundle: true,
        format: 'esm',
        platform: 'neutral',
        target: 'es2022',
        treeShaking: true,
        minifySyntax: true,
        minifyWhitespace: !local,
        minifyIdentifiers: !local,
        keepNames: !local,
        define: {
            'import.meta.requestFixtures': String(local),
            'import.meta.openRouterFixtures': String(
                local && profile.services.includes('openRouter'),
            ),
        },
        legalComments: 'none',
        metafile: true,
        logLevel: 'silent',
        plugins: [
            {
                name: 'edge-dependency-profile',
                setup(plugin) {
                    plugin.onLoad({ filter: /\.ts$/ }, (args) => {
                        if (!specialize) return undefined
                        const kind = Object.keys(compiler.sources).find(
                            (key) =>
                                compiler.sources[key].fileName === args.path,
                        )
                        if (!kind) return undefined
                        return {
                            contents: compiler.specialize(kind, profile),
                            loader: 'ts',
                            resolveDir: path.dirname(args.path),
                        }
                    })
                    plugin.onResolve(
                        { filter: /^(?:npm:)?@supabase\/supabase-js(?:@2)?$/ },
                        () => ({ path: databaseClientPackage, external: true }),
                    )
                    plugin.onResolve(
                        { filter: /^(node:|npm:|jsr:|https?:)/ },
                        (args) => ({ path: args.path, external: true }),
                    )
                    plugin.onResolve({ filter: /^[^./]/ }, async (args) => {
                        const mapped = importMap[args.path]
                        if (mapped && /^(npm:|jsr:|https?:)/.test(mapped))
                            return { path: mapped, external: true }
                        if (args.path.startsWith('@app/common/'))
                            return {
                                path: path.join(
                                    compiler.shared,
                                    'vendored/common',
                                    args.path.slice('@app/common/'.length),
                                ),
                            }
                        const packageName = args.path.startsWith('@')
                            ? args.path.split('/').slice(0, 2).join('/')
                            : args.path.split('/')[0]
                        // Existing installed packages are pinned in emitted npm
                        // specifiers. A missing package remains a build error.
                        const installed = JSON.parse(
                            await readFile(
                                path.join(
                                    root,
                                    'node_modules',
                                    packageName,
                                    'package.json',
                                ),
                                'utf8',
                            ),
                        )
                        require.resolve(args.path)
                        return {
                            path: `npm:${packageName}@${installed.version}${args.path.slice(packageName.length)}`,
                            external: true,
                        }
                    })
                },
            },
        ],
    }
    const result = await build(options)
    const output = result.outputFiles[0]
    const summary = {
        name,
        ...profile,
        bytes: output.contents.byteLength,
        inputs: Object.entries(
            result.metafile.outputs[Object.keys(result.metafile.outputs)[0]]
                .inputs,
        )
            .filter(([, value]) => value.bytesInOutput > 0)
            .map(([file]) => file)
            .sort(),
        externalImports: result.metafile.outputs[
            Object.keys(result.metafile.outputs)[0]
        ].imports
            .map((item) => item.path)
            .sort(),
    }
    if (compare) {
        specialize = false
        const baseline = await build({
            ...options,
            define: {
                ...options.define,
                'import.meta.openRouterFixtures': String(local),
            },
        })
        summary.fullCatalogBytes = baseline.outputFiles[0].contents.byteLength
        summary.reductionPercent = Math.round(
            (1 - summary.bytes / summary.fullCatalogBytes) * 100,
        )
    }
    await mkdir(path.dirname(output.path), { recursive: true })
    await writeFile(output.path + '.tmp', output.contents)
    await rename(output.path + '.tmp', output.path)
    await writeFile(
        path.join(
            path.dirname(output.path),
            local ? 'dependencies.local.json' : 'dependencies.json',
        ),
        JSON.stringify(summary, null, 2) + '\n',
    )
    summaries.push(summary)
    process.stdout.write(
        `${name}: ${Math.round(summary.bytes / 1024)} KiB; ${profile.services.length} services, ${profile.storage.length} stores, ${profile.workflows.length} workflows${compare ? `; ${summary.reductionPercent}% smaller than full catalog` : ''}\n`,
    )
}
const selectedEntries = entries.filter(
    (entry) =>
        !requested.length ||
        requested.includes(path.basename(path.dirname(entry))),
)
if (analyzeOnly) {
    for (const entry of selectedEntries) {
        const name = path.basename(path.dirname(entry))
        process.stdout.write(
            JSON.stringify({ name, ...compiler.analyze(entry) }) + '\n',
        )
    }
} else {
    const queue = [...selectedEntries]
    await Promise.all(
        Array.from(
            { length: Math.min(compileConcurrency, queue.length) },
            async () => {
                while (queue.length) {
                    try {
                        await compileEntry(queue.shift())
                    } catch (error) {
                        // The other workers take no new function.
                        queue.length = 0
                        throw error
                    }
                }
            },
        ),
    )
}
if (!analyzeOnly) {
    process.stdout.write(
        `Compiled ${summaries.length} cloud functions with selected dependency profiles.\n`,
    )
}
