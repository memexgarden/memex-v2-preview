import { execFileSync } from 'node:child_process'
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath, URL } from 'node:url'
import { build } from 'esbuild'
import ts from 'typescript'

const repo = fileURLToPath(new URL('../../', import.meta.url))
const runtimeDeps = path.join(
    repo,
    'client/touchpoints/self-hosting/runtime-dependencies',
)
const defaultVersions = JSON.parse(
    await readFile(path.join(runtimeDeps, 'package.json'), 'utf8'),
).dependencies
const compileConcurrency = 8
const { packageManager } = JSON.parse(
    await readFile(path.join(repo, 'package.json'), 'utf8'),
)

// Preserve the deployed handler, including the original body parser and auth
// wrapper. Only the single, top-level HTTP listener becomes a module export.
function exportHandler(entry, source) {
    const file = ts.createSourceFile(entry, source, ts.ScriptTarget.Latest)
    const listeners = file.statements.filter((statement) => {
        if (!ts.isExpressionStatement(statement)) return false
        const call = statement.expression
        return (
            ts.isCallExpression(call) &&
            call.expression.getText(file) === 'Deno.serve'
        )
    })
    if (
        listeners.length !== 1 ||
        listeners[0].expression.arguments.length !== 1
    ) {
        throw new Error(
            'Expected exactly one top-level Deno.serve(handler) in ' + entry,
        )
    }
    const listener = listeners[0]
    return (
        source.slice(0, listener.getStart(file)) +
        'export default (' +
        listener.expression.arguments[0].getText(file) +
        ');\n' +
        source.slice(listener.end)
    )
}

// The downloaded sources use npm: imports, sometimes with an exact version or
// a major. Resolve unversioned imports against the repo's existing runtime pins.
function resolveNpm(specifier, dependencies) {
    const match =
        /^(?<name>(?:@[^/@]+\/)?[^/@]+)(?:@(?<version>[^/]+))?(?<subpath>\/.*)?$/.exec(
            specifier,
        )
    if (!match) throw new Error('Unsupported npm specifier: ' + specifier)
    const { name, version, subpath = '' } = match.groups
    const pin =
        version && /^\d+\.\d+\.\d+(?:-[\w.-]+)?$/.test(version)
            ? version
            : defaultVersions[name]
    if (!pin || (version && version !== pin && version !== pin.split('.')[0])) {
        throw new Error(
            'Missing a compatible locked runtime dependency for ' + specifier,
        )
    }
    if (dependencies[name] && dependencies[name] !== pin) {
        throw new Error('Conflicting snapshots of ' + name)
    }
    dependencies[name] = pin
    return { path: name + subpath, external: true }
}

async function compileFunction({ snapshotDir, stageDir, row, dependencies }) {
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(row.slug))
        throw new Error('Invalid function slug')
    const filename = path.basename(row.entrypoint_path ?? '')
    if (filename !== 'index.js') {
        throw new Error(
            'Expected a compiled production entrypoint for ' + row.slug,
        )
    }
    const root = path.join(snapshotDir, 'functions')
    const entry = path.join(root, row.slug, filename)
    const outfile = path.join(stageDir, 'functions', row.slug, 'index.mjs')
    const source = exportHandler(entry, await readFile(entry, 'utf8'))
    const platform = 'memex-node-platform'
    const defines = {
        Deno: 'nodeFunctionHost',
        'globalThis.Deno': 'nodeFunctionHost',
    }
    await build({
        absWorkingDir: root,
        stdin: {
            contents: source,
            sourcefile: entry,
            resolveDir: path.dirname(entry),
            loader: 'js',
        },
        outfile,
        bundle: true,
        platform: 'node',
        target: 'node24',
        format: 'esm',
        charset: 'utf8',
        minifyWhitespace: true,
        logLevel: 'silent',
        inject: [platform],
        define: defines,
        plugins: [
            {
                name: 'deployed-function-imports',
                setup(plugin) {
                    plugin.onResolve(
                        { filter: /^memex-node-platform$/ },
                        () => ({ path: platform, namespace: platform }),
                    )
                    plugin.onLoad(
                        { filter: /.*/, namespace: platform },
                        () => ({
                            contents: [
                                'import {readFile} from "node:fs/promises";',
                                'export const nodeFunctionHost = {env:{get:name=>process.env[name]},',
                                'readFile:path=>readFile(path),readTextFile:path=>readFile(path,"utf8")};',
                            ].join('\n'),
                        }),
                    )
                    plugin.onResolve({ filter: /^npm:/ }, (args) =>
                        resolveNpm(args.path.slice(4), dependencies),
                    )
                    plugin.onResolve({ filter: /^jsr:@std\/uuid$/ }, () => ({
                        path: 'uuid',
                        namespace: 'std-uuid',
                    }))
                    plugin.onLoad(
                        { filter: /.*/, namespace: 'std-uuid' },
                        () => ({
                            contents:
                                'import {v5 as generate,validate} from "npm:uuid";export {validate};export const v5={generate:(namespace,bytes)=>generate(bytes,namespace)};',
                        }),
                    )
                    plugin.onResolve(
                        { filter: /^(?:https?:|jsr:)/ },
                        (args) => {
                            throw new Error(
                                'Unresolved external dependency: ' + args.path,
                            )
                        },
                    )
                },
            },
        ],
    })
}

export async function compileRailwayFunctionSnapshot({
    snapshotDir,
    stageDir,
    functions,
    writeLockfile = true,
}) {
    const dependencies = {}
    if (functions.some((row) => row.verify_jwt)) {
        resolveNpm('@supabase/supabase-js', dependencies)
    }
    // esbuild compiles in its own process, so several functions compile at
    // once.
    const queue = [...functions]
    await Promise.all(
        Array.from(
            { length: Math.min(compileConcurrency, queue.length) },
            async () => {
                while (queue.length) {
                    const row = queue.shift()
                    try {
                        await compileFunction({
                            snapshotDir,
                            stageDir,
                            row,
                            dependencies,
                        })
                    } catch (error) {
                        // The other workers take no new function.
                        queue.length = 0
                        throw new Error(
                            'Failed to build ' + row.slug + ': ' + error.message,
                            { cause: error },
                        )
                    }
                }
            },
        ),
    )
    await mkdir(stageDir, { recursive: true })
    if (!writeLockfile) {
        return { dependencies }
    }
    const manifest = {
        name: 'memex-railway-functions',
        private: true,
        type: 'module',
        engines: { node: '>=24 <25' },
        packageManager,
        dependencies: Object.fromEntries(Object.entries(dependencies).sort()),
    }
    await writeFile(
        path.join(stageDir, 'package.json'),
        JSON.stringify(manifest, null, 2) + '\n',
    )
    await cp(
        path.join(runtimeDeps, 'pnpm-lock.yaml'),
        path.join(stageDir, 'pnpm-lock.yaml'),
    )
    execFileSync(
        'pnpm',
        [
            'install',
            '--lockfile-only',
            '--no-frozen-lockfile',
            '--ignore-scripts',
            '--ignore-workspace',
            '--prefer-offline',
        ],
        {
            cwd: stageDir,
            stdio: ['ignore', 'pipe', 'inherit'],
        },
    )
    return { dependencies }
}
