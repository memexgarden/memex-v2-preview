#!/usr/bin/env node
// The whole local suite in one command: `pnpm run test:e2e:full`.
//
// 1. Setup: `e2e:ns build` (only changed parts), then at once: the client,
//    mobile and scripts unit tests, and every namespace the run needs
//    (created when missing, restarted with down + up when the launcher, the
//    namespace tool, provider-keys.env or the .env base part changed since
//    this script last started it, otherwise refreshed). The extension build
//    is prepared as soon as its namespace is ready.
// 2. Main phase: every job starts as soon as its own setup step is done
//    (no gate between them), capped at --max-browsers headless browsers:
//    four web groups, the extension suite (fresh-install + signed-in shards),
//    the backend integration files (2 slots: 4 vitest workers), idle sleep
//    and the Stripe-free test. The default cap of 8 keeps the 1-minute load
//    near 2x the 12 cores; 12 browsers drove it to 24-42 and 8 tests failed
//    only under that load (2026-12-08).
// 3. Mobile phase (after the main phase), only when the native app or its
//    shell JavaScript or the mobile scenarios changed since the last
//    successful mobile run (.cache/e2e/mobile-last-run.json); --mobile
//    forces it, --no-mobile skips it. Boots the Android emulator, rebuilds
//    or swaps the iOS bundle and rebuilds the APK only as needed, then runs
//    testing/e2e/mobile/scripts/run-parallel.mjs for Android and, after the
//    emulator stopped, for iOS on one simulator. Measured 2026-12-08: two
//    simulators alone, or one simulator next to the emulator, keep the CPU
//    at 0 % idle and fail tests that pass on each device alone.
// 4. Output: one log per step and a summary in .cache/e2e/full-run/<time>/;
//    exit 1 when any step failed. Ctrl-C stops every process group.
//
// Usage: node testing/e2e/scripts/run-full.mjs [--mobile | --no-mobile]
//          [--mobile-check] [--max-browsers N] [--keep-up]
//   --mobile-check  print the mobile decision and exit (dry run)
//   --keep-up       leave the namespaces running afterwards (default: down
//                   those this run started; ones already up stay up)
// Env: E2E_FULL_MAX_BROWSERS (default 8), E2E_EXTENSION_SHARDS (default 4),
//   E2E_FULL_IOS_SIMULATORS (comma-separated UDIDs, default one), E2E_FULL_ANDROID_SERIAL,
//   E2E_FULL_ANDROID_AVD.

import { execFileSync, spawn } from 'node:child_process'
import { createBrowserSlotPool } from './run-full-browser-slots.mjs'
import { createHash } from 'node:crypto'
import {
    closeSync,
    existsSync,
    mkdirSync,
    openSync,
    readFileSync,
    readdirSync,
    rmSync,
    statSync,
    writeFileSync,
} from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const repoRoot = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../../..',
)
const e2eHome = path.join(repoRoot, '.cache/e2e')
const nsTool = 'testing/e2e/scripts/backend-namespace.mjs'
const overridesMarker = '# >>> e2e namespace overrides (backend-namespace.mjs)'
const mobileRecordFile = path.join(e2eHome, 'mobile-last-run.json')

// ---------------------------------------------------------------- options

const argv = process.argv.slice(2)
const flag = (name) => argv.includes(name)
const option = (name) => {
    const i = argv.indexOf(name)
    return i === -1 ? undefined : argv[i + 1]
}
const known = [
    '--mobile',
    '--no-mobile',
    '--mobile-check',
    '--keep-up',
    '--max-browsers',
]
for (let i = 0; i < argv.length; i++) {
    if (!known.includes(argv[i])) {
        console.error(`Unknown argument ${argv[i]}`)
        console.error(
            'Usage: run-full.mjs [--mobile | --no-mobile] [--mobile-check] [--max-browsers N] [--keep-up]',
        )
        process.exit(2)
    }
    if (argv[i] === '--max-browsers') i++
}
if (flag('--mobile') && flag('--no-mobile')) {
    console.error('--mobile and --no-mobile exclude each other.')
    process.exit(2)
}
const maxBrowsers = Number(
    option('--max-browsers') ?? process.env.E2E_FULL_MAX_BROWSERS ?? 8,
)
if (!Number.isInteger(maxBrowsers) || maxBrowsers < 1) {
    console.error('--max-browsers takes a whole number of at least 1.')
    process.exit(2)
}
const extensionShards = Number(process.env.E2E_EXTENSION_SHARDS?.trim() || 4)
const iosSimulators = (
    process.env.E2E_FULL_IOS_SIMULATORS ??
    '5B7DDFA8-0483-48E7-9F77-E401989E1EBC'
).split(',')
const androidSerial = process.env.E2E_FULL_ANDROID_SERIAL ?? 'emulator-5556'
const androidAvd = process.env.E2E_FULL_ANDROID_AVD ?? 'memex_android_36_e2e2'

// -------------------------------------------------------------- namespaces

// keys: what a newly created namespace gets in provider-keys.env (copied from
// the repo's env files, never printed). Existing files are left alone.
const namespaces = {
    harness: { offset: 1000, keys: ['stripe', 'openrouter', 'e2eOpenrouter'] },
    library: { offset: 1100, keys: ['stripe', 'openrouter'] },
    backend: { offset: 1300, keys: ['stripe', 'openrouter'] },
    content: { offset: 1400, keys: ['stripe', 'openrouter', 'e2eOpenrouter'] },
    ai: { offset: 1500, keys: ['stripe', 'openrouter', 'e2eOpenrouter'] },
    idle: { offset: 1800, keys: ['stripe'], idleSleep: true },
    extension: {
        offset: 1900,
        keys: ['stripe', 'openrouter', 'e2eOpenrouter'],
    },
    // The Stripe-free account deletion test needs a stack without any key.
    nostripe: { offset: 3600, keys: [] },
    mobile: { offset: 1200, keys: ['stripe', 'openrouter'], mobile: true },
    mobile2: { offset: 4300, keys: ['stripe', 'openrouter'], mobile: true },
}
const keySources = {
    stripe: ['server/.env.local', 'STRIPE_SECRET_KEY', 'STRIPE_SECRET_KEY'],
    openrouter: [
        'server/.env.external-apis.local',
        'OPENROUTER_API_KEY',
        'OPENROUTER_API_KEY',
    ],
    e2eOpenrouter: [
        'server/.env.external-apis.local',
        'OPENROUTER_API_KEY',
        'E2E_OPENROUTER_API_KEY',
    ],
}

// --------------------------------------------------------------- web groups

const webGroups = [
    {
        ns: 'content',
        workers: 2,
        folders:
            'save-outbox facebook instagram kindle-import mobile-bottom-sheet obsidian twitter',
    },
    {
        ns: 'library',
        workers: 2,
        folders: 'content-viewer dashboard search views',
    },
    {
        ns: 'harness',
        workers: 2,
        folders:
            'auth entitlements help onboarding self-hosting ui-theme user-data-migration user-profile annotations editor settings sharing tag-picker',
    },
    {
        ns: 'ai',
        workers: 1,
        folders: 'agent-chat ai-runtime auto-tagging prompt-templates',
    },
]
{
    // Every scenario folder must belong to one group (extension has its own job).
    const assigned = new Set(webGroups.flatMap((g) => g.folders.split(' ')))
    const missing = readdirSync(
        path.join(repoRoot, 'testing/e2e/scenarios'),
    ).filter((name) => name !== 'extension' && !assigned.has(name))
    if (missing.length) {
        console.error(
            `Scenario folders without a group in run-full.mjs: ${missing.join(', ')}`,
        )
        process.exit(2)
    }
}

// ------------------------------------------------------------------ helpers

const sha = (...parts) => {
    const hash = createHash('sha256')
    for (const part of parts) hash.update(part ?? '\0none\0').update('\0')
    return hash.digest('hex').slice(0, 16)
}
const readJson = (file) => {
    try {
        return JSON.parse(readFileSync(file, 'utf8'))
    } catch {
        return undefined
    }
}
const writeJson = (file, value) =>
    writeFileSync(file, `${JSON.stringify(value, null, 4)}\n`)
const git = (args) =>
    execFileSync('git', args, {
        cwd: repoRoot,
        encoding: 'utf8',
        maxBuffer: 256 * 1024 * 1024,
    })
const nsHome = (ns) => path.join(e2eHome, ns)
const nsInfo = (ns) => readJson(path.join(nsHome(ns), 'namespace.json'))
const envValue = (text, name) =>
    new RegExp(`^${name}=(.*)$`, 'm')
        .exec(text)?.[1]
        ?.trim()
        .replace(/^(['"])(.*)\1$/, '$2')
const publishableKey = (ns) => {
    const file = path.join(nsHome(ns), '.env')
    return existsSync(file)
        ? envValue(readFileSync(file, 'utf8'), 'MEMEX_PUBLISHABLE_KEY')
        : undefined
}
const filesUnder = (dir) => {
    const out = []
    const walk = (d) => {
        for (const entry of readdirSync(d, { withFileTypes: true })) {
            const full = path.join(d, entry.name)
            if (entry.isDirectory()) walk(full)
            else out.push(full)
        }
    }
    if (existsSync(dir)) walk(dir)
    return out.sort()
}

// What a running namespace's processes were started with: the launcher (runs
// from the repository), the namespace tool (writes the .env overrides),
// provider-keys.env and the .env base part. Hashed, never printed.
function launcherStamp(ns) {
    const files = [
        ...filesUnder(path.join(repoRoot, 'server/launcher')),
        path.join(repoRoot, 'scripts/dev/local-functions-env.mjs'),
        path.join(repoRoot, 'server/services/railway/auth/credential.mjs'),
        path.join(repoRoot, nsTool),
    ]
    const hash = createHash('sha256')
    for (const file of files) {
        hash.update(`${path.relative(repoRoot, file)}\0`)
        if (existsSync(file)) hash.update(readFileSync(file))
    }
    const keys = path.join(nsHome(ns), 'provider-keys.env')
    hash.update('\0keys\0')
    if (existsSync(keys)) hash.update(readFileSync(keys))
    const env = path.join(nsHome(ns), '.env')
    hash.update('\0env\0')
    if (existsSync(env))
        hash.update(readFileSync(env, 'utf8').split(overridesMarker)[0])
    return hash.digest('hex').slice(0, 16)
}

async function answers(baseUrl) {
    try {
        const response = await fetch(new URL('/runtime-config.js', baseUrl), {
            signal: AbortSignal.timeout(3_000),
        })
        await response.arrayBuffer()
        return response.ok
    } catch {
        return false
    }
}

// --------------------------------------------------- mobile change decision

const mobileRoot = 'client/touchpoints/mobile'
// Not part of the app: docs, store texts, lint/type/test config, tests.
const mobileIgnored = [
    /^client\/touchpoints\/mobile\/(docs|store-listings|\.cursor|\.vscode)\//,
    /^client\/touchpoints\/mobile\/(README\.md|tsconfig[^/]*\.json|vitest\.config\.ts|\.gitignore)$/,
    /\.(test|spec)\.[cm]?[jt]sx?$/,
]
// Needs a native build (iOS: full Xcode build instead of a bundle swap).
const mobileNative = [
    /^client\/touchpoints\/mobile\/(plugins|assets)\//,
    /^client\/touchpoints\/mobile\/(app\.config\.ts|app\.base\.json|package\.json|eas\.json)$/,
]
const mobileTests = [
    /^testing\/e2e\/mobile\//,
    /^testing\/e2e\/page-objects\/mobile\//,
]

// Files outside the mobile folder that the shell's JS bundle reads: the
// import closure from the mobile sources through the Metro aliases
// (metro.config.js: `~/`, `@/`, `@app/common/`) and relative imports.
// Type-only imports are left out (Metro strips them).
function shellClosure() {
    const aliases = [
        ['~/', `${mobileRoot}/src/`],
        ['@/', 'client/src/'],
        ['@app/common/', 'common/src/'],
    ]
    const exts = [
        '.ts',
        '.tsx',
        '.js',
        '.jsx',
        '.mjs',
        '.json',
        '.native.ts',
        '.native.tsx',
        '.ios.ts',
        '.ios.tsx',
        '.android.ts',
        '.android.tsx',
    ]
    const patterns = [
        /(?:^|[\s;])(?:import|export)\s+(?!type\s)[^'";]*?from\s*['"]([^'"]+)['"]/g,
        /(?:^|[\s;])import\s*['"]([^'"]+)['"]/g,
        /import\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
        /require\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
    ]
    const isFile = (p) => {
        try {
            return statSync(p).isFile()
        } catch {
            return false
        }
    }
    const resolve = (from, spec) => {
        let base
        const alias = aliases.find(([prefix]) => spec.startsWith(prefix))
        if (alias)
            base = path.join(repoRoot, alias[1], spec.slice(alias[0].length))
        else if (spec.startsWith('.'))
            base = path.resolve(path.dirname(from), spec)
        else return []
        const stems = [base]
        if (/\.[cm]?js$/.test(base)) stems.push(base.replace(/\.[cm]?js$/, ''))
        const found = []
        for (const stem of stems) {
            if (isFile(stem)) found.push(stem)
            for (const ext of exts) {
                if (isFile(stem + ext)) found.push(stem + ext)
                if (isFile(path.join(stem, `index${ext}`)))
                    found.push(path.join(stem, `index${ext}`))
            }
        }
        return found
    }
    const roots = [
        `${mobileRoot}/index.js`,
        ...filesUnder(path.join(repoRoot, mobileRoot, 'app')).map((f) =>
            path.relative(repoRoot, f),
        ),
        ...filesUnder(path.join(repoRoot, mobileRoot, 'src')).map((f) =>
            path.relative(repoRoot, f),
        ),
    ]
    const seen = new Set()
    const queue = roots.map((f) => path.join(repoRoot, f))
    while (queue.length) {
        const file = queue.pop()
        if (
            seen.has(file) ||
            file.includes(`${path.sep}node_modules${path.sep}`)
        )
            continue
        seen.add(file)
        if (!/\.([cm]?[jt]sx?)$/.test(file) || /\.(test|spec)\./.test(file))
            continue
        const text = readFileSync(file, 'utf8')
        for (const pattern of patterns) {
            for (const match of text.matchAll(pattern)) {
                for (const target of resolve(file, match[1])) {
                    if (!seen.has(target)) queue.push(target)
                }
            }
        }
    }
    return [...seen]
        .map((f) => path.relative(repoRoot, f))
        .filter((f) => !f.startsWith('..') && !f.startsWith(mobileRoot))
}

// Blob ids of every input file, tracked or untracked, as in the working tree.
function mobileFingerprint() {
    const listed = git([
        'ls-files',
        '-c',
        '-o',
        '--exclude-standard',
        '-z',
        '--',
        mobileRoot,
        'testing/e2e/mobile',
        'testing/e2e/page-objects/mobile',
    ])
        .split('\0')
        .filter(Boolean)
    const files = [...new Set([...listed, ...shellClosure()])]
        .filter((f) => !mobileIgnored.some((re) => re.test(f)))
        .filter((f) => existsSync(path.join(repoRoot, f)))
        .sort()
    const ids = execFileSync('git', ['hash-object', '--stdin-paths'], {
        cwd: repoRoot,
        input: files.join('\n'),
        encoding: 'utf8',
        maxBuffer: 64 * 1024 * 1024,
    })
        .trim()
        .split('\n')
    return Object.fromEntries(files.map((f, i) => [f, ids[i]]))
}

// The values each app has baked in: a recreated namespace needs a new bundle.
const appStamp = (ns) => sha(nsInfo(ns)?.baseUrl, publishableKey(ns))

function mobileDecision() {
    const files = mobileFingerprint()
    const record = readJson(mobileRecordFile)
    const changed = []
    if (record?.files) {
        for (const [file, id] of Object.entries(files)) {
            if (record.files[file] !== id) changed.push(file)
        }
        for (const file of Object.keys(record.files)) {
            if (!(file in files)) changed.push(file)
        }
    }
    const kind = (f) =>
        mobileTests.some((re) => re.test(f))
            ? 'test'
            : mobileNative.some((re) => re.test(f))
              ? 'native'
              : 'shell'
    const native = changed.some((f) => kind(f) === 'native')
    const shell = !record || changed.some((f) => kind(f) === 'shell')
    const iosApp = path.join(e2eHome, 'mobile-app/ios/Memex.app')
    const apk = path.join(e2eHome, 'mobile2-app/android/memex.apk')
    const iosStale = record?.appStamps?.mobile !== appStamp('mobile')
    const androidStale = record?.appStamps?.mobile2 !== appStamp('mobile2')
    let reason
    let run
    if (flag('--no-mobile')) [run, reason] = [false, '--no-mobile']
    else if (flag('--mobile')) [run, reason] = [true, '--mobile']
    else if (!record)
        [run, reason] = [
            true,
            `no successful mobile run recorded in ${path.relative(repoRoot, mobileRecordFile)}`,
        ]
    else if (changed.length)
        [run, reason] = [
            true,
            `${changed.length} mobile input file(s) changed since ${record.commit.slice(0, 9)} (${record.finishedAt})`,
        ]
    else
        [run, reason] = [
            false,
            `no mobile input changed since the last successful run at ${record.commit.slice(0, 9)} (${record.finishedAt}); web changes reach the app from the namespace`,
        ]
    const ios =
        !existsSync(iosApp) || native
            ? 'build'
            : shell || iosStale
              ? 'swap-bundle'
              : 'none'
    const android =
        !existsSync(apk) || native || shell || androidStale ? 'build' : 'none'
    return {
        run,
        reason,
        changed,
        inputs: Object.keys(files).length,
        closure: Object.keys(files).filter(
            (f) => !f.startsWith(mobileRoot) && !f.startsWith('testing/'),
        ).length,
        ios,
        android,
        files,
    }
}

function printMobileDecision(d) {
    console.log(`[full] mobile: ${d.run ? 'RUN' : 'skip'} (${d.reason})`)
    console.log(
        `[full] mobile inputs: ${d.inputs} files (${d.closure} shell-JS files outside ${mobileRoot})`,
    )
    if (d.changed.length) {
        console.log(
            `[full] changed: ${d.changed.slice(0, 15).join(', ')}${d.changed.length > 15 ? `, … (${d.changed.length})` : ''}`,
        )
    }
    if (d.run)
        console.log(`[full] app builds: iOS ${d.ios}, Android ${d.android}`)
}

if (flag('--mobile-check')) {
    printMobileDecision(mobileDecision())
    process.exit(0)
}

// ------------------------------------------------------------- run handling

const stamp = new Date()
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\..*/, '')
    .replace('T', '-')
const runDir = path.join(e2eHome, 'full-run', stamp)
const logDir = path.join(runDir, 'logs')
const reportDir = path.join(runDir, 'reports')
mkdirSync(logDir, { recursive: true })
mkdirSync(reportDir, { recursive: true })
const started = Date.now()
const rel = (p) => path.relative(repoRoot, p)
const say = (line) =>
    console.log(
        `[full ${String(Math.round((Date.now() - started) / 1000)).padStart(4)} s] ${line}`,
    )

const children = new Set()
const results = []
let aborting = false

// Runs one step in its own process group with its output in logs/<name>.log.
function task(
    name,
    command,
    args,
    { cwd = repoRoot, env = {}, phase, report } = {},
) {
    if (aborting) return Promise.resolve(1)
    const log = path.join(logDir, `${name}.log`)
    const fd = openSync(log, 'w')
    const result = { name, phase, start: Date.now(), log, report }
    results.push(result)
    say(`start ${name}`)
    const child = spawn(command, args, {
        cwd,
        env: { ...process.env, ...env },
        stdio: ['ignore', fd, fd],
        detached: true,
    })
    children.add(child)
    return new Promise((resolve) => {
        const finish = (code) => {
            children.delete(child)
            closeSync(fd)
            result.end = Date.now()
            result.code = code
            result.cancelled = aborting
            say(
                `${code === 0 ? 'done' : `FAILED (${code})`} ${name} in ${Math.round((result.end - result.start) / 1000)} s`,
            )
            resolve(code)
        }
        child.on('error', (error) => {
            writeFileSync(log, `${error.stack}\n`, { flag: 'a' })
            finish(1)
        })
        child.on('exit', (code, signal) => finish(code ?? (signal ? 1 : 0)))
    })
}

// A step that did not run because what it needs failed.
function skipped(name, phase, why) {
    results.push({
        name,
        phase,
        start: Date.now(),
        end: Date.now(),
        code: 'skipped',
        note: why,
    })
    say(`skip ${name}: ${why}`)
    return 1
}

const node = process.execPath
const ns = (name, args, options) => task(name, node, [nsTool, ...args], options)

// ---------------------------------------------------------- load sampling

let peakLoad = 0
let minFree = 100
const sample = () => {
    peakLoad = Math.max(peakLoad, os.loadavg()[0])
    try {
        const free = Number(
            /(\d+)%/.exec(
                execFileSync('memory_pressure', { encoding: 'utf8' })
                    .split('\n')
                    .filter(Boolean)
                    .pop(),
            )?.[1],
        )
        if (Number.isFinite(free)) minFree = Math.min(minFree, free)
    } catch {
        // memory_pressure is macOS only.
    }
}
sample()
const sampler = setInterval(sample, 15_000)
const ticker = setInterval(() => {
    const running = results
        .filter((r) => r.end === undefined)
        .map((r) => r.name)
    say(
        `running: ${running.join(', ') || '-'} · load ${os.loadavg()[0].toFixed(1)} · browsers ${getBrowsersInUse()}/${maxBrowsers}`,
    )
}, 60_000)

// --------------------------------------------------------- browser slots

const { withBrowsers, getBrowsersInUse } = createBrowserSlotPool(maxBrowsers)

// ------------------------------------------------------------- namespaces

function writeProviderKeys(name) {
    const file = path.join(nsHome(name), 'provider-keys.env')
    if (existsSync(file)) return
    mkdirSync(nsHome(name), { recursive: true, mode: 0o700 })
    const lines = []
    for (const key of namespaces[name].keys) {
        const [source, from, to] = keySources[key]
        const full = path.join(repoRoot, source)
        const value = existsSync(full)
            ? envValue(readFileSync(full, 'utf8'), from)
            : undefined
        if (!value) {
            say(
                `warning: ${from} not found in ${source}; ${name} gets no ${to}`,
            )
            continue
        }
        lines.push(`${to}=${value}`)
    }
    writeFileSync(file, lines.length ? `${lines.join('\n')}\n` : '', {
        mode: 0o600,
    })
}

function addIdleSleep(name) {
    const file = path.join(nsHome(name), '.env')
    const text = readFileSync(file, 'utf8')
    if (/^MEMEX_IDLE_SLEEP_MINUTES=/m.test(text)) return false
    const [base, ...rest] = text.split(overridesMarker)
    const lines =
        'MEMEX_IDLE_SLEEP_MINUTES=1\nMEMEX_REALTIME_IDLE_SLEEP_MINUTES=1\n'
    writeFileSync(
        file,
        [base.replace(/\n*$/, '\n') + lines, ...rest].join(overridesMarker),
        { mode: 0o600 },
    )
    return true
}

// Up to date and running afterwards; resolves true on success.
async function ensureNamespace(name) {
    const { offset, idleSleep } = namespaces[name]
    const step = `ns-${name}`
    const up = ['up', name, '--port-offset', String(offset)]
    const recordFile = path.join(nsHome(name), 'full-run.json')
    let info = nsInfo(name)
    let code
    if (!info) {
        writeProviderKeys(name)
        code = await ns(step, up, { phase: 'setup' })
        if (code === 0 && idleSleep && addIdleSleep(name)) {
            code = await ns(`${step}-down`, ['down', name], { phase: 'setup' })
            if (code === 0)
                code = await ns(`${step}-up`, up, { phase: 'setup' })
        }
    } else {
        if (info.portOffset !== offset) {
            return (
                skipped(
                    step,
                    'setup',
                    `${name} uses offset ${info.portOffset}, expected ${offset}`,
                ) && false
            )
        }
        const running = await answers(info.baseUrl)
        if (running) alreadyRunning.add(name)
        const current =
            readJson(recordFile)?.launcherStamp === launcherStamp(name)
        if (running && current) {
            code = await ns(step, ['refresh', name], { phase: 'setup' })
        } else {
            // Stopped, or started with another launcher/env: down + up (up
            // copies newer build parts).
            code = running
                ? await ns(`${step}-down`, ['down', name], { phase: 'setup' })
                : 0
            if (code === 0) code = await ns(step, up, { phase: 'setup' })
        }
    }
    if (code === 0)
        writeJson(recordFile, {
            launcherStamp: launcherStamp(name),
            at: new Date().toISOString(),
        })
    return code === 0
}

// ---------------------------------------------------------------- reports

function e2eReport(dir) {
    const run = readJson(path.join(repoRoot, dir, 'report.json'))?.run
    if (!run?.summary) return undefined
    const s = run.summary
    return {
        passed: s.passed + (s.flaky ?? 0),
        failed: s.failed + (s.interrupted ?? 0),
        skipped: s.skipped,
        summary: `${dir}/summary.md`,
    }
}
function vitestReport(file) {
    const r = readJson(file)
    if (!r) return undefined
    return {
        passed: r.numPassedTests,
        failed: r.numFailedTests,
        skipped: r.numPendingTests + (r.numTodoTests ?? 0),
        summary: rel(file),
    }
}
function nodeTestReport(log) {
    const text = existsSync(log) ? readFileSync(log, 'utf8') : ''
    const n = (k) =>
        Number(
            new RegExp(`^ℹ ${k} (\\d+)`, 'm').exec(text)?.[1] ??
                new RegExp(`^# ${k} (\\d+)`, 'm').exec(text)?.[1] ??
                NaN,
        )
    if (Number.isNaN(n('pass'))) return undefined
    return {
        passed: n('pass'),
        failed: n('fail'),
        skipped: n('skipped') + (n('todo') || 0),
        summary: rel(log),
    }
}
function sumReports(dirs) {
    const parts = dirs.map(e2eReport)
    if (parts.some((p) => !p)) return undefined
    return {
        passed: parts.reduce((a, p) => a + p.passed, 0),
        failed: parts.reduce((a, p) => a + p.failed, 0),
        skipped: parts.reduce((a, p) => a + p.skipped, 0),
        summary:
            dirs.length === 1
                ? parts[0].summary
                : `${dirs[0].replace(/-[^-/]+$/, '')}-*/summary.md (${dirs.length})`,
    }
}
// A stale report from an earlier run must not count for this one.
const clearReports = (dirs) =>
    dirs.forEach((dir) =>
        rmSync(path.join(repoRoot, dir, 'report.json'), { force: true }),
    )

// ------------------------------------------------------------------- jobs

function unitJobs() {
    const vitest = (name, filter) => {
        const out = path.join(reportDir, `${name}.json`)
        return task(
            name,
            'pnpm',
            [
                '--filter',
                filter,
                'exec',
                'vitest',
                'run',
                '--silent=passed-only',
                '--reporter=default',
                '--reporter=json',
                `--outputFile=${out}`,
            ],
            {
                phase: 'setup',
                report: () => vitestReport(out),
            },
        )
    }
    const scriptTests = readdirSync(path.join(repoRoot, 'scripts'))
        .filter((f) => f.endsWith('.test.ts'))
        .map((f) => `scripts/${f}`)
    return [
        vitest('unit-client', 'client'),
        vitest('unit-mobile', 'mobile'),
        task('unit-scripts', node, ['--test', ...scriptTests], {
            phase: 'setup',
            report: () => nodeTestReport(path.join(logDir, 'unit-scripts.log')),
        }),
    ]
}

function webJob({ ns: name, workers, folders }, ready) {
    const out = `testing/e2e/.artifacts/full-${name}`
    const job = `web-${name}`
    return ready.then((ok) => {
        if (!ok) return skipped(job, 'main', `namespace ${name} not ready`)
        clearReports([out])
        return withBrowsers(workers, () =>
            task(
                job,
                node,
                [
                    nsTool,
                    'run',
                    name,
                    '--workers',
                    String(workers),
                    '--output',
                    out,
                    ...folders
                        .split(' ')
                        .map((f) => `testing/e2e/scenarios/${f}/`),
                ],
                {
                    phase: 'main',
                    report: () => e2eReport(out),
                },
            ),
        )
    })
}

async function extensionJob(ready) {
    const name = 'extension'
    if (!(await ready))
        return (
            skipped(
                'extension-prepare',
                'setup',
                'namespace extension not ready',
            ) && skipped('extension', 'main', 'namespace extension not ready')
        )
    const env = {
        E2E_EXTENSION_NAMESPACE: name,
        E2E_EXTENSION_PORT_OFFSET: String(namespaces[name].offset),
        E2E_EXTENSION_KEEP_BACKEND: '1',
    }
    // The extension build reads the web part's inputs plus the namespace's
    // origin and key; rebuild only when one of them changed.
    const webHash = readJson(path.join(e2eHome, '_build/state.json'))?.parts
        ?.web?.hash
    const buildStamp = sha(webHash, nsInfo(name)?.baseUrl, publishableKey(name))
    const recordFile = path.join(nsHome(name), 'full-run-extension.json')
    const fresh =
        webHash &&
        readJson(recordFile)?.buildStamp === buildStamp &&
        existsSync(path.join(nsHome(name), 'extension/manifest.json'))
    const prepared = await task(
        'extension-prepare',
        'pnpm',
        [
            'exec',
            'tsx',
            'testing/e2e/extension/prepare.ts',
            ...(fresh ? ['--skip-build'] : []),
        ],
        { env, phase: 'setup' },
    )
    if (prepared !== 0)
        return skipped('extension', 'main', 'extension-prepare failed')
    writeJson(recordFile, { buildStamp, at: new Date().toISOString() })
    const outs = [
        `testing/e2e/.artifacts/extension-${name}-fresh`,
        ...Array.from({ length: extensionShards }, (_, i) =>
            extensionShards === 1
                ? `testing/e2e/.artifacts/extension-${name}-shared`
                : `testing/e2e/.artifacts/extension-${name}-shared-${i + 1}of${extensionShards}`,
        ),
    ]
    clearReports(outs)
    return withBrowsers(1 + extensionShards, () =>
        task(
            'extension',
            'pnpm',
            ['exec', 'tsx', 'testing/e2e/extension/run.ts', '--skip-build'],
            {
                env,
                phase: 'main',
                report: () => sumReports(outs),
            },
        ),
    )
}

// slots: browser slots the job holds (the main backend job runs 4 vitest
// workers against its namespace, about the load of 2 browsers).
function backendJob(job, name, files, ready, slots = 0) {
    const out = path.join(reportDir, `${job}.json`)
    const run = (fn) => (slots ? withBrowsers(slots, fn) : fn())
    return ready.then((ok) =>
        ok
            ? run(() =>
                  task(
                      job,
                      'pnpm',
                      [
                          'exec',
                          'vitest',
                          'run',
                          ...files,
                          '--reporter=default',
                          '--reporter=json',
                          `--outputFile=${out}`,
                      ],
                      {
                          cwd: path.join(repoRoot, 'server'),
                          env: { MEMEX_TEST_NAMESPACE: name },
                          phase: 'main',
                          report: () => vitestReport(out),
                      },
                  ),
              )
            : skipped(job, 'main', `namespace ${name} not ready`),
    )
}

const idleFile = 'src/features/self-hosting/launcher-idle-sleep.test.ts'
const noStripeFile = 'src/features/users/delete-account-without-stripe.test.ts'
const backendFiles = filesUnder(path.join(repoRoot, 'server/src'))
    .map((f) => path.relative(path.join(repoRoot, 'server'), f))
    .filter(
        (f) => f.endsWith('.test.ts') && f !== idleFile && f !== noStripeFile,
    )

// ----------------------------------------------------------------- mobile

async function mobilePhase(decision) {
    const iosNs = 'mobile'
    const androidNs = 'mobile2'
    const nsReady = Object.fromEntries(
        [iosNs, androidNs].map((n) => [n, ensureNamespace(n)]),
    )
    const boot = task(
        'android-boot',
        node,
        [
            'testing/e2e/mobile/scripts/run-parallel.mjs',
            '--boot-only',
            '--android',
            `${androidNs}:${androidSerial}`,
            '--android-avd',
            androidAvd,
        ],
        { phase: 'mobile' },
    )
    const iosApp = nsReady[iosNs].then((ok) => {
        if (!ok)
            return skipped('ios-app', 'mobile', `namespace ${iosNs} not ready`)
        if (decision.ios === 'none') return 0
        return task(
            `ios-app-${decision.ios}`,
            node,
            [
                'testing/e2e/mobile/scripts/build-app.mjs',
                iosNs,
                'ios',
                ...(decision.ios === 'swap-bundle' ? ['--swap-bundle'] : []),
            ],
            { phase: 'mobile' },
        )
    })
    const androidApp = nsReady[androidNs].then((ok) => {
        if (!ok)
            return skipped(
                'android-app',
                'mobile',
                `namespace ${androidNs} not ready`,
            )
        if (decision.android === 'none') return 0
        return task(
            'android-app-build',
            node,
            ['testing/e2e/mobile/scripts/build-app.mjs', androidNs, 'android'],
            { phase: 'mobile' },
        )
    })
    const codes = await Promise.all([boot, iosApp, androidApp])
    if (codes.some((c) => c !== 0)) {
        stopEmulator()
        return skipped('mobile', 'mobile', 'a mobile setup step failed')
    }
    const iosOuts = iosSimulators.map((_, i) =>
        iosSimulators.length === 1
            ? `testing/e2e/.artifacts/mobile-${iosNs}-ios`
            : `testing/e2e/.artifacts/mobile-${iosNs}-ios-${i + 1}of${iosSimulators.length}`,
    )
    const androidOut = `testing/e2e/.artifacts/mobile-${androidNs}-android`
    clearReports([...iosOuts, androidOut])
    // One device at a time: Android (run-parallel stops the emulator at its
    // end), then iOS.
    const androidCode = await task(
        'mobile-android',
        node,
        [
            'testing/e2e/mobile/scripts/run-parallel.mjs',
            '--android',
            `${androidNs}:${androidSerial}`,
            '--android-avd',
            androidAvd,
        ],
        {
            phase: 'mobile',
            report: () => sumReports([androidOut]),
        },
    )
    const iosCode = await task(
        'mobile-ios',
        node,
        [
            'testing/e2e/mobile/scripts/run-parallel.mjs',
            '--ios',
            `${iosNs}:${iosSimulators.join(',')}`,
        ],
        {
            phase: 'mobile',
            report: () => sumReports(iosOuts),
        },
    )
    const code = androidCode === 0 && iosCode === 0 ? 0 : 1
    if (code === 0) {
        writeJson(mobileRecordFile, {
            commit: git(['rev-parse', 'HEAD']).trim(),
            finishedAt: new Date().toISOString(),
            appStamps: {
                [iosNs]: appStamp(iosNs),
                [androidNs]: appStamp(androidNs),
            },
            files: decision.files,
        })
    }
    return code
}

function stopEmulator() {
    try {
        execFileSync('adb', ['-s', androidSerial, 'emu', 'kill'], {
            stdio: 'ignore',
            timeout: 10_000,
        })
    } catch {
        // Not running.
    }
}

// --------------------------------------------------------------- shutdown

let mobileStarted = false
async function stopNamespaces(names) {
    if (flag('--keep-up')) return
    await Promise.all(
        names
            .filter((n) => nsInfo(n) && !alreadyRunning.has(n))
            .map(
                (n) =>
                    new Promise((resolve) => {
                        const child = spawn(node, [nsTool, 'down', n], {
                            cwd: repoRoot,
                            stdio: 'ignore',
                        })
                        child.on('exit', resolve)
                        child.on('error', resolve)
                    }),
            ),
    )
}

let usedNamespaces = []
// Namespaces that answered before this run: left running at the end.
const alreadyRunning = new Set()
for (const signal of ['SIGINT', 'SIGTERM']) {
    process.on(signal, async () => {
        if (aborting) return
        aborting = true
        say(`${signal}: stopping ${children.size} step(s)`)
        const groups = [...children].map((c) => c.pid)
        const kill = (sig) =>
            groups.forEach((pid) => {
                try {
                    process.kill(-pid, sig)
                } catch {
                    /* gone */
                }
            })
        kill('SIGINT')
        const deadline = Date.now() + 15_000
        while (children.size && Date.now() < deadline)
            await new Promise((r) => setTimeout(r, 250))
        if (children.size) kill('SIGKILL')
        if (mobileStarted) {
            stopEmulator()
            for (const device of [...iosSimulators, androidSerial]) {
                const stateDir = path.join(e2eHome, 'agent-device', device)
                if (!existsSync(stateDir)) continue
                try {
                    execFileSync(
                        path.join(repoRoot, 'node_modules/.bin/agent-device'),
                        ['daemon', 'stop', '--state-dir', stateDir],
                        { stdio: 'ignore', timeout: 15_000 },
                    )
                } catch {
                    /* already stopped */
                }
            }
        }
        say(
            flag('--keep-up')
                ? 'namespaces kept running (--keep-up)'
                : 'stopping namespaces',
        )
        await stopNamespaces(usedNamespaces)
        clearInterval(sampler)
        clearInterval(ticker)
        writeSummary('cancelled')
        process.exit(130)
    })
}

// ---------------------------------------------------------------- summary

function writeSummary(state) {
    const wall = Math.round((Date.now() - started) / 1000)
    const rows = results.map((r) => {
        let rep
        try {
            rep = r.end !== undefined && r.report ? r.report() : undefined
        } catch {
            rep = undefined
        }
        const status =
            r.code === 'skipped'
                ? 'not run'
                : r.end === undefined || (r.cancelled && r.code !== 0)
                  ? 'cancelled'
                  : r.code === 0
                    ? 'ok'
                    : `failed (${r.code})`
        return {
            job: r.name,
            phase: r.phase,
            seconds:
                r.end !== undefined
                    ? Math.round((r.end - r.start) / 1000)
                    : Math.round((Date.now() - r.start) / 1000),
            status,
            passed: rep?.passed ?? '',
            failed: rep?.failed ?? '',
            skipped: rep?.skipped ?? '',
            summary: rep?.summary ?? (r.log ? rel(r.log) : (r.note ?? '')),
        }
    })
    const failed = rows.filter((r) => r.status !== 'ok')
    const head =
        '| Job | Phase | Seconds | Status | Passed | Failed | Skipped | Summary |\n| --- | --- | --- | --- | --- | --- | --- | --- |'
    const table = rows
        .map(
            (r) =>
                `| ${r.job} | ${r.phase} | ${r.seconds} | ${r.status} | ${r.passed} | ${r.failed} | ${r.skipped} | ${r.summary} |`,
        )
        .join('\n')
    const text = [
        `# Full local run ${stamp}: ${state === 'cancelled' ? 'CANCELLED' : failed.length ? 'FAILED' : 'passed'}`,
        '',
        `Wall time ${Math.floor(wall / 60)} min ${wall % 60} s · peak 1-min load ${peakLoad.toFixed(1)} · lowest free memory ${minFree} % · max browsers ${maxBrowsers}`,
        '',
        head,
        table,
        '',
        `Logs: ${rel(logDir)}`,
        '',
    ].join('\n')
    writeFileSync(path.join(runDir, 'summary.md'), text)
    writeJson(path.join(runDir, 'summary.json'), {
        state,
        wallSeconds: wall,
        peakLoad,
        minFree,
        rows,
    })
    console.log(`\n${text}`)
    return failed.length === 0
}

// -------------------------------------------------------------------- main

say(`run folder ${rel(runDir)}`)
const decision = mobileDecision()
printMobileDecision(decision)
const mainNamespaces = Object.keys(namespaces).filter(
    (n) => !namespaces[n].mobile,
)
usedNamespaces = decision.run ? Object.keys(namespaces) : mainNamespaces

const built = await task('build', node, [nsTool, 'build'], { phase: 'setup' })
if (built !== 0) {
    say('the build failed; nothing else runs')
} else {
    const ready = Object.fromEntries(
        mainNamespaces.map((n) => [n, ensureNamespace(n)]),
    )
    await Promise.all([
        ...unitJobs(),
        ...webGroups.map((g) => webJob(g, ready[g.ns])),
        extensionJob(ready.extension),
        backendJob('backend', 'backend', backendFiles, ready.backend, 2),
        backendJob('backend-idle', 'idle', [idleFile], ready.idle),
        backendJob(
            'backend-nostripe',
            'nostripe',
            [noStripeFile],
            ready.nostripe,
        ),
    ])
    if (decision.run && !aborting) {
        say('main phase done; mobile phase')
        mobileStarted = true
        await mobilePhase(decision)
    }
}
if (!aborting) {
    say(
        flag('--keep-up')
            ? 'namespaces kept running (--keep-up)'
            : 'stopping namespaces',
    )
    await stopNamespaces(usedNamespaces)
    clearInterval(sampler)
    clearInterval(ticker)
    process.exit(writeSummary('finished') ? 0 : 1)
}
