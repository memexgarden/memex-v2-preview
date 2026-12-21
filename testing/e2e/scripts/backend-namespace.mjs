#!/usr/bin/env node
// Isolated launcher stacks for web black-box E2E runs.
//
// Each namespace is a full native-launcher stack (Postgres, PostgREST,
// Realtime, Qdrant, object storage, core with auth/storage/functions and the
// self-hosted web server, gateway, workers, provider runtime) with its own
// home under .cache/e2e/<namespace>, its own ports and its own copy of the
// runtime bundles and the self-hosted web build. Program binaries come from
// the developer's launcher cache and are only read.
//
// Usage: node testing/e2e/scripts/backend-namespace.mjs --help

import { randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import net from 'node:net'
import path from 'node:path'
import process from 'node:process'
import {
    build,
    buildComplete,
    buildIdOf,
    copyParts,
    e2eRoot,
    forcedParts,
    launcherCli,
    launcherEnv,
    launcherStatusJson,
    log,
    partInputHash,
    partNames,
    readBuildState,
    repoRoot,
    runInherit,
    waitForApp,
} from './namespace-build.mjs'
import { namespaceSeedStatus, seedNamespace } from './seed-namespace.mjs'

const defaultProgramCache = path.join(
    repoRoot,
    '.cache/native-backend/programs',
)
const overridesMarker = '# >>> e2e namespace overrides (backend-namespace.mjs)'
const namespacePattern = /^[a-z0-9][a-z0-9-]{0,39}$/
// The developer's stack uses offset 0 and some processes on +100.
const minPortOffset = 200

function usage() {
    return `E2E backend namespaces (isolated native-launcher stacks)

Usage:
  node testing/e2e/scripts/backend-namespace.mjs <command> [namespace] [options]

Commands:
  build                         Build the parts whose inputs changed since their last
                                build (runtime/function bundles, self-hosted web app)
                                into .cache/e2e/_build (shared by namespaces)
  build-key                     Print one key of everything that a build reads; CI
                                names its saved build after it (--built: the key that
                                the build in _build was made from)
  up <ns> --port-offset <N>     Start (and on first use create) a namespace stack;
                                builds first when no build exists, copies parts
                                that are newer than the namespace's
  refresh <ns>                  Copy newer parts into a namespace: a web change
                                needs no restart, a runtime change restarts only
                                core, workers and provider-runtime
  down <ns>                     Stop the namespace's services, keep its data
  destroy <ns>                  Stop and delete the namespace home
  status <ns>                   Launcher status of the namespace
  seed <ns>                     Seed reusable test accounts (once per namespace; --reseed to replace)
  env <ns>                      Print the namespace's URLs and paths (JSON, no secrets)
  run <ns> [e2e run args...]    Run e2e against the namespace, output under
                                testing/e2e/.artifacts/<ns> (e.g. --workers 2)
  list                          List namespaces and their offsets

Options:
  --port-offset <N>   Multiple of 100, at least ${minPortOffset}. Remembered after the first up.
  --no-old-parts      (build) Delete the older folders of each part after the build
  --rebuild           (build, up) Rebuild every part even when its inputs did not change
  --server            (build, up) Rebuild the runtime/function bundles
  --web               (build, up) Rebuild the web app
  --refresh           (up, refresh) Copy every part again, even when the namespace has it
  --no-seed           (up) Skip seeding reusable test accounts on startup
  --no-optional       (up) Do not download the optional programs (ffmpeg, muse)
  --reseed            (up, seed) Recreate seeded test accounts even if already seeded
  --cache-dir <dir>   Program binaries (default: .cache/native-backend/programs)
`
}

function parseArgs(argv) {
    const positionals = []
    const flags = {}
    const passthrough = []
    for (let index = 0; index < argv.length; index += 1) {
        const arg = argv[index]
        if (arg === '--') {
            passthrough.push(...argv.slice(index + 1))
            break
        }
        if (positionals[0] === 'run' && positionals.length >= 2) {
            passthrough.push(...argv.slice(index))
            break
        }
        if (!arg.startsWith('--')) {
            positionals.push(arg)
            continue
        }
        const name = arg.slice(2)
        if (['port-offset', 'cache-dir'].includes(name)) {
            flags[name] = argv[index + 1]
            index += 1
        } else {
            flags[name] = true
        }
    }
    return { positionals, flags, passthrough }
}

function namespaceHome(namespace) {
    if (!namespacePattern.test(namespace ?? '')) {
        throw new Error(
            `Namespace must match ${namespacePattern} (got ${JSON.stringify(namespace)}).`,
        )
    }
    return path.join(e2eRoot, namespace)
}

function namespaceFile(home) {
    return path.join(home, 'namespace.json')
}

async function readNamespace(home) {
    const file = namespaceFile(home)
    if (!existsSync(file)) return null
    return JSON.parse(await readFile(file, 'utf8'))
}

function parseEnvFile(text) {
    const values = {}
    for (const line of text.split('\n')) {
        const trimmed = line.trim()
        if (!trimmed || trimmed.startsWith('#')) continue
        const eq = trimmed.indexOf('=')
        if (eq <= 0) continue
        let value = trimmed.slice(eq + 1)
        if (
            value.length >= 2 &&
            ((value.startsWith('"') && value.endsWith('"')) ||
                (value.startsWith("'") && value.endsWith("'")))
        ) {
            value = value.slice(1, -1)
        }
        values[trimmed.slice(0, eq)] = value
    }
    return values
}

async function refresh(namespace, flags) {
    const home = namespaceHome(namespace)
    const info = await readNamespace(home)
    if (!info) throw new Error(`Namespace ${namespace} does not exist.`)
    const started = Date.now()
    const state = await readBuildState()
    if (!buildComplete(state)) {
        throw new Error('No complete build yet. Run "pnpm run e2e:ns build".')
    }
    const { parts, restarted } = await copyParts({
        home,
        cacheDir: info.cacheDir,
        have: info.parts,
        state,
        force: Boolean(flags.refresh),
    })
    const updated = { ...info, parts, buildId: buildIdOf(state) }
    await writeFile(
        namespaceFile(home),
        `${JSON.stringify(updated, null, 4)}\n`,
    )
    if (restarted.length > 0) await waitForApp(info.baseUrl)
    log(
        `Namespace ${namespace} refreshed in ${((Date.now() - started) / 1000).toFixed(1)} s`,
    )
}

function portFree(port) {
    return new Promise((resolve) => {
        const server = net.createServer()
        server.once('error', () => resolve(false))
        server.listen({ port, host: '127.0.0.1', exclusive: true }, () => {
            server.close(() => resolve(true))
        })
    })
}

async function loadConfig(home, cacheDir) {
    // Imported lazily: the launcher config module reads the repository layout.
    const { loadLauncherConfig } = await import(
        path.join(repoRoot, 'server/launcher/config.mjs')
    )
    const env = { ...process.env }
    // The namespace's .env decides everything; inherited launcher variables
    // would point the namespace at another stack.
    for (const name of Object.keys(env)) {
        if (
            name.startsWith('MEMEX_LAUNCHER_') ||
            name === 'MEMEX_ENV_FILE' ||
            name === 'MEMEX_RUNTIME_ROOT'
        ) {
            delete env[name]
        }
    }
    const previous = process.env
    process.env = env
    try {
        return await loadLauncherConfig({
            mode: 'local',
            homeDir: home,
            cacheDir,
        })
    } finally {
        process.env = previous
    }
}

function namespacePorts(offset) {
    // rest (3000) + 1000 would hit Realtime's internal port (4000) of the stack
    // 1000 below it, and 4000 + 1000 is macOS AirPlay (5000). Both move by 50.
    return {
        PGRST_SERVER_PORT: 3050 + offset,
        PGRST_ADMIN_SERVER_PORT: 3051 + offset,
        REALTIME_INTERNAL_PORT: 4050 + offset,
    }
}

async function writeOverrides({ home, offset }) {
    const envFile = path.join(home, '.env')
    const current = await readFile(envFile, 'utf8')
    const base = current.split(overridesMarker)[0].replace(/\n*$/, '\n')
    const serverPort = 3210 + offset
    const origin = `http://localhost:${serverPort}`
    const lines = [
        '',
        overridesMarker,
        '# Rewritten on every `up`; edit backend-namespace.mjs instead.',
        `MEMEX_LAUNCHER_PORT_OFFSET=${offset}`,
        // No repository env file (server/.env.local, server/functions/.env,
        // server/services/local/.env) reaches the namespace: only this file.
        'MEMEX_LAUNCHER_ISOLATED_ENV=true',
        ...Object.entries(namespacePorts(offset)).map(([k, v]) => `${k}=${v}`),
        `MEMEX_PUBLIC_ORIGIN=${origin}`,
        `MEMEX_WEB_PORT=${serverPort}`,
        `MEMEX_WEB_APP_ORIGIN=${origin}`,
        `MEMEX_RUNTIME_ROOT=${path.join(home, 'runtime')}`,
        `MEMEX_WEB_ROOT=${path.join(home, 'web')}`,
        'MEMEX_SOCIAL_PROVIDER_MODE=disabled',
        // Test backends never report to Memex's real Sentry.
        'MEMEX_DISABLE_SENTRY=1',
        '',
    ]
    // Secrets self-hosted setup generates per instance
    // (client/touchpoints/self-hosting/setup/server.mjs persistentSecret) and
    // local mode used to inherit from repo env files. Generated once per
    // namespace and kept in <home>/generated-secrets.env.
    const generatedFile = path.join(home, 'generated-secrets.env')
    const generated = existsSync(generatedFile)
        ? (await readFile(generatedFile, 'utf8')).trim()
        : ''
    const missing = ['OPENROUTER_KEY_ENCRYPTION_KEY'].filter(
        (name) => !new RegExp(`^${name}=`, 'm').test(generated),
    )
    if (missing.length > 0) {
        const added = missing.map(
            (name) => `${name}=${randomBytes(32).toString('base64url')}`,
        )
        await writeFile(
            generatedFile,
            [generated, ...added].filter(Boolean).join('\n') + '\n',
            { mode: 0o600 },
        )
    }
    lines.push(
        '# Generated per namespace (generated-secrets.env)',
        (await readFile(generatedFile, 'utf8')).trim(),
        '',
    )
    // Optional per-namespace provider keys (never committed, never printed):
    // <home>/provider-keys.env is appended last, so it wins over everything
    // above and can enable a paid provider (for example
    // MEMEX_SOCIAL_PROVIDER_MODE=socialcrawl). The only way a key reaches a
    // namespace.
    const providerKeysFile = path.join(home, 'provider-keys.env')
    if (existsSync(providerKeysFile)) {
        lines.push(
            '# Provider keys from provider-keys.env',
            (await readFile(providerKeysFile, 'utf8')).trim(),
            '',
        )
    }
    await writeFile(envFile, base + lines.join('\n'), { mode: 0o600 })
}

async function up(namespace, flags) {
    const home = namespaceHome(namespace)
    const existing = await readNamespace(home)
    const offset = Number(flags['port-offset'] ?? existing?.portOffset)
    if (
        !Number.isSafeInteger(offset) ||
        offset < minPortOffset ||
        offset % 100 !== 0
    ) {
        throw new Error(
            `Pass --port-offset <N>: a multiple of 100, at least ${minPortOffset} (see .cache/e2e-round/HARNESS.md for the allocation table).`,
        )
    }
    if (existing && existing.portOffset !== offset) {
        throw new Error(
            `Namespace ${namespace} uses offset ${existing.portOffset}. Destroy it first to change the offset.`,
        )
    }
    for (const other of await listNamespaces()) {
        if (other.namespace !== namespace && other.portOffset === offset) {
            throw new Error(
                `Offset ${offset} belongs to namespace ${other.namespace}.`,
            )
        }
    }
    const cacheDir = path.resolve(flags['cache-dir'] ?? defaultProgramCache)
    if (!existsSync(cacheDir)) {
        throw new Error(
            `Program cache ${cacheDir} does not exist. Pass --cache-dir, or run the dev launcher install once.`,
        )
    }

    let state = await readBuildState()
    const force = forcedParts(flags)
    if (!buildComplete(state) || force.runtime || force.web) {
        state = await build({ force })
    }

    await mkdir(home, { recursive: true, mode: 0o700 })
    // The first load writes the namespace's .env with fresh credentials.
    await loadConfig(home, cacheDir)
    await writeOverrides({ home, offset })

    const buildId = buildIdOf(state)
    const { parts } = await copyParts({
        home,
        cacheDir,
        have: existing?.parts,
        state,
        force: Boolean(flags.refresh),
    })

    const config = await loadConfig(home, cacheDir)
    const status = await launcherStatusJson(home, cacheDir).catch(() => [])
    const running = new Set(
        status.filter((s) => s.state === 'running').map((s) => s.name),
    )
    const busy = []
    for (const [name, port] of Object.entries(config.ports)) {
        if (!(await portFree(port))) busy.push(`${name}=${port}`)
    }
    if (busy.length && running.size === 0) {
        throw new Error(
            `Ports already in use for namespace ${namespace} (offset ${offset}): ${busy.join(', ')}. Pick another offset.`,
        )
    }

    const info = {
        namespace,
        portOffset: offset,
        buildId,
        parts,
        home,
        envFile: path.join(home, '.env'),
        baseUrl: config.publicOrigin,
        apiUrl: config.apiOrigin,
        ports: config.ports,
        logsDir: config.logsDir,
        cacheDir,
    }
    await writeFile(namespaceFile(home), `${JSON.stringify(info, null, 4)}\n`)

    const started = Date.now()
    await runInherit(
        process.execPath,
        [
            launcherCli,
            'up',
            '--home',
            home,
            '--cache-dir',
            cacheDir,
            '--port-offset',
            String(offset),
            ...(flags['no-optional'] ? ['--no-optional'] : []),
        ],
        { env: launcherEnv() },
    )
    await waitForApp(info.baseUrl)
    if (!flags['no-seed']) {
        const seedStatus = namespaceSeedStatus(home)
        if (seedStatus.ready) {
            await seedNamespace(namespace, { reseed: Boolean(flags.reseed) })
        } else {
            log(
                `Skipping seed (${seedStatus.missing.join(', ')} not set in provider-keys.env); run "pnpm run e2e:ns seed ${namespace}" after adding keys.`,
            )
        }
    }
    log(
        `Namespace ${namespace} is up in ${Math.round((Date.now() - started) / 1000)} s`,
    )
    printEnv(info)
}

async function launcher(namespace, args) {
    const home = namespaceHome(namespace)
    const info = await readNamespace(home)
    if (!info) throw new Error(`Namespace ${namespace} does not exist.`)
    await runInherit(
        process.execPath,
        [launcherCli, ...args, '--home', home, '--cache-dir', info.cacheDir],
        { env: launcherEnv() },
    )
    return info
}

async function destroy(namespace) {
    const home = namespaceHome(namespace)
    if (await readNamespace(home)) {
        await launcher(namespace, ['stop', 'all'])
    }
    await rm(home, { recursive: true, force: true })
    log(`Namespace ${namespace} deleted`)
}

async function listNamespaces() {
    if (!existsSync(e2eRoot)) return []
    const result = []
    for (const entry of await readdir(e2eRoot)) {
        const info = await readNamespace(path.join(e2eRoot, entry)).catch(
            () => null,
        )
        if (info) result.push(info)
    }
    return result.sort((a, b) => a.portOffset - b.portOffset)
}

function printEnv(info) {
    process.stdout.write(
        `${JSON.stringify(
            {
                namespace: info.namespace,
                portOffset: info.portOffset,
                baseUrl: info.baseUrl,
                apiUrl: info.apiUrl,
                credentials: `${info.envFile} (MEMEX_SERVICE_ROLE_KEY, read by testing/e2e/fixtures.ts)`,
                logs: info.logsDir,
                buildId: info.buildId,
                runScenarios: `E2E_NAMESPACE=${info.namespace} pnpm exec e2e run --output testing/e2e/.artifacts/${info.namespace} <files or --grep>`,
            },
            null,
            4,
        )}\n`,
    )
}

async function runScenarios(namespace, args) {
    const info = await readNamespace(namespaceHome(namespace))
    if (!info) throw new Error(`Namespace ${namespace} does not exist.`)
    const hasOutput = args.some(
        (arg) => arg === '--output' || arg.startsWith('--output='),
    )
    await runInherit(
        'pnpm',
        [
            'exec',
            'e2e',
            'run',
            ...(hasOutput
                ? []
                : ['--output', `testing/e2e/.artifacts/${namespace}`]),
            ...args,
        ],
        { env: { ...process.env, E2E_NAMESPACE: namespace } },
    )
}

async function main() {
    const { positionals, flags, passthrough } = parseArgs(process.argv.slice(2))
    const [command, namespace] = positionals
    if (!command || flags.help || command === 'help') {
        process.stdout.write(usage())
        return
    }
    switch (command) {
        case 'build':
            await build({
                force: forcedParts(flags),
                noOldParts: Boolean(flags['no-old-parts']),
            })
            return
        case 'build-key': {
            // --built: the hashes that the finished build in _build was made from.
            const built = flags.built ? await readBuildState() : null
            const hashes = built
                ? partNames.map((name) => built.parts[name]?.hash)
                : await Promise.all(partNames.map(partInputHash))
            process.stdout.write(`${hashes.join('-')}\n`)
            return
        }
        case 'refresh':
            await refresh(namespace, flags)
            return
        case 'up':
            await up(namespace, flags)
            return
        case 'down':
            await launcher(namespace, ['stop', 'all'])
            return
        case 'destroy':
            await destroy(namespace)
            return
        case 'status':
            await launcher(namespace, ['status'])
            return
        case 'seed':
            await seedNamespace(namespace, { reseed: Boolean(flags.reseed) })
            return
        case 'env': {
            const info = await readNamespace(namespaceHome(namespace))
            if (!info) throw new Error(`Namespace ${namespace} does not exist.`)
            printEnv(info)
            return
        }
        case 'run':
            await runScenarios(namespace, passthrough)
            return
        case 'list':
            for (const info of await listNamespaces()) {
                process.stdout.write(
                    `${info.namespace}\toffset ${info.portOffset}\t${info.baseUrl}\n`,
                )
            }
            return
        default:
            throw new Error(`Unknown command ${command}\n\n${usage()}`)
    }
}

main().catch((error) => {
    process.stderr.write(`[e2e-ns] ${error.message}\n`)
    process.exitCode = 1
})
