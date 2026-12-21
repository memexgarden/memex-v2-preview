import { Buffer } from 'node:buffer'
import { once } from 'node:events'
import { closeSync, existsSync, openSync, rmSync } from 'node:fs'
import {
    mkdir,
    open,
    readdir,
    readFile,
    rename,
    rm,
    stat,
    writeFile,
} from 'node:fs/promises'
import os from 'node:os'
import process from 'node:process'
import readline from 'node:readline/promises'
import { setTimeout as sleep } from 'node:timers/promises'
import { spawn } from 'node:child_process'
import { join, relative, resolve, sep } from 'node:path'
import { performance } from 'node:perf_hooks'
import { readTscWatchStatus, repoRoot } from './tsc-watch-status.mjs'

// Shares heavy checks (type checks, lint, builds) between all callers.
//
// Per check name at most one run is in progress, and a run is never
// cancelled. A caller accepts only a run that starts after its request; all
// callers that wait when a run ends are served by one next run. The run is a
// detached process that writes its output to files under build/check-runs/,
// so a killed caller never kills it. Across all names at most
// MEMEX_HEAVY_CHECK_CONCURRENCY (default 2) runs are in progress on this
// machine. One heavy run (a Vite build target, a type check) uses about one
// core and up to 2 GB of RAM, and a web build runs several targets at once
// (about 3.5 GB peak); 2 keeps a 32 GB machine responsive. Set 1 to save RAM,
// or more on a larger machine. With --watcher-tsconfig the check is answered from a live
// `tsc-watch-reporter.mjs` watcher of that tsconfig instead.
//
// Usage: node scripts/checks/run-shared-check.mjs [--no-confirm]
//   [--watcher-tsconfig <tsconfig>] [--merge-lint-files] <name> <command> [...args]
// With --merge-lint-files, the args after the first `--` are the caller's
// files: callers that wait together are linted in one run over all their files.

const now = () => performance.timeOrigin + performance.now()
const requestedAt = now()

const pollMs = 200
const watcherPollMs = 100
// tsc batches file events for about 250 ms. An idle watcher that starts no
// cycle within this window after a request has nothing newer to check.
const watcherSettleMs = 2000
const keepFinishedRunsMs = 30 * 60_000
const confirmationText = 'run full check'
const runRoot = process.env.MEMEX_SHARED_CHECK_ROOT?.trim()
    ? resolve(process.env.MEMEX_SHARED_CHECK_ROOT)
    : resolve(repoRoot, 'build/check-runs')
const slotRoot = process.env.MEMEX_HEAVY_CHECK_SLOT_ROOT?.trim()
    ? resolve(process.env.MEMEX_HEAVY_CHECK_SLOT_ROOT)
    : join(os.tmpdir(), 'memex-heavy-check-slots')
const slotLimit = Math.max(
    1,
    Number.parseInt(process.env.MEMEX_HEAVY_CHECK_CONCURRENCY ?? '', 10) || 2,
)

// Environment that changes what a command does. Callers only share a run
// when these match.
const fingerprintEnvNames = new Set([
    'BUILD_TARGET',
    'CI',
    'MODE',
    'NODE_ENV',
    'NODE_OPTIONS',
    'NO_CLEAN',
])
const fingerprintEnvPrefixes = ['MEMEX_', 'VITE_', 'EXPO_', 'SENTRY_']
const ignoredEnvPrefixes = [
    'MEMEX_FULL_CHECK_CONFIRMED',
    'MEMEX_SHARED_CHECK_',
    'MEMEX_HEAVY_CHECK_',
]

function usage() {
    process.stderr.write(
        'Usage: node scripts/checks/run-shared-check.mjs [--no-confirm] [--watcher-tsconfig <tsconfig>] [--merge-lint-files] <name> <command> [...args]\n',
    )
    process.exit(1)
}

function log(name, message) {
    process.stderr.write(`[shared-check:${name}] ${message}\n`)
}

function clock(time) {
    return new Date(time).toLocaleTimeString('en-GB', { hour12: false })
}

function isAlive(pid) {
    if (!Number.isInteger(pid)) return false
    try {
        process.kill(pid, 0)
        return true
    } catch (error) {
        return error?.code === 'EPERM'
    }
}

async function readJson(path) {
    try {
        return JSON.parse(await readFile(path, 'utf8'))
    } catch (error) {
        if (error?.code === 'ENOENT' || error instanceof SyntaxError) {
            return null
        }
        throw error
    }
}

async function writeJsonAtomic(path, data) {
    const temporaryPath = `${path}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`
    await writeFile(temporaryPath, JSON.stringify(data, null, 4))
    await rename(temporaryPath, path)
}

// mkdir locks with stale recovery: a lock whose owner is dead, or that has
// no owner file after 30 s, is removed.
async function removeStaleLock(lockDir) {
    const owner = await readJson(join(lockDir, 'owner.json')).catch(() => null)
    if (owner && Number.isInteger(owner.pid)) {
        if (isAlive(owner.pid)) return false
        await rm(lockDir, { recursive: true, force: true })
        return true
    }
    const lockAge = await stat(lockDir)
        .then((details) => Date.now() - details.mtimeMs)
        .catch(() => 0)
    if (lockAge > 30_000) {
        await rm(lockDir, { recursive: true, force: true })
        return true
    }
    return false
}

async function tryLock(lockDir, owner) {
    for (let attempt = 0; attempt < 2; attempt++) {
        try {
            await mkdir(lockDir)
        } catch (error) {
            if (error?.code !== 'EEXIST') throw error
            if (await removeStaleLock(lockDir)) continue
            return false
        }
        try {
            await writeJsonAtomic(join(lockDir, 'owner.json'), owner)
        } catch (error) {
            await rm(lockDir, { recursive: true, force: true })
            throw error
        }
        return true
    }
    return false
}

async function tryAcquireSlot(owner) {
    await mkdir(slotRoot, { recursive: true })
    for (let index = 0; index < slotLimit; index++) {
        const slotDir = join(slotRoot, String(index))
        if (await tryLock(slotDir, owner)) return slotDir
    }
    return null
}

async function writeChunk(stream, chunk) {
    if (!stream.write(chunk)) await once(stream, 'drain')
}

// Copies the bytes a log file gained since the last call to a stream.
async function pump(path, state, stream) {
    let handle
    try {
        handle = await open(path, 'r')
    } catch (error) {
        if (error?.code === 'ENOENT') return
        throw error
    }
    try {
        const buffer = Buffer.alloc(64 * 1024)
        while (true) {
            const { bytesRead } = await handle.read(
                buffer,
                0,
                buffer.length,
                state.offset,
            )
            if (bytesRead === 0) return
            state.offset += bytesRead
            await writeChunk(stream, Buffer.from(buffer.subarray(0, bytesRead)))
        }
    } finally {
        await handle.close()
    }
}

// The detached process of one run: runs the command at nice 10 with its
// output in the run folder, records the exit code and frees the slot.
async function runWorker(runDir) {
    const meta = await readJson(join(runDir, 'meta.json'))
    const stdoutFd = openSync(join(runDir, 'stdout.log'), 'a')
    const stderrFd = openSync(join(runDir, 'stderr.log'), 'a')
    const child = spawn('nice', ['-n', '10', meta.command, ...meta.args], {
        cwd: meta.cwd,
        env: process.env,
        stdio: ['ignore', stdoutFd, stderrFd],
    })
    // A worker that is stopped leaves no result, so the waiting callers
    // start a new run. The command must not keep running beside it.
    for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
        process.on(signal, () => {
            child.kill(signal)
            rmSync(meta.slotDir, { recursive: true, force: true })
            process.exit(1)
        })
    }
    const exitCode = await new Promise((resolveRun) => {
        child.once('error', (error) => {
            writeFile(join(runDir, 'stderr.log'), `${error.message}\n`, {
                flag: 'a',
            }).finally(() => resolveRun(1))
        })
        child.once('close', (code, signal) =>
            resolveRun(signal ? 1 : (code ?? 1)),
        )
    })
    closeSync(stdoutFd)
    closeSync(stderrFd)
    await writeJsonAtomic(join(runDir, 'result.json'), {
        exitCode,
        finishedAt: now(),
    })
    await rm(meta.slotDir, { recursive: true, force: true })
}

const argv = process.argv.slice(2)
if (argv[0] === '--worker') {
    await runWorker(argv[1])
    process.exit(0)
}

let skipConfirmation = false
let watcherTsconfig
let mergeLintFiles = false
while (argv[0]?.startsWith('--')) {
    const option = argv.shift()
    if (option === '--no-confirm') skipConfirmation = true
    else if (option === '--merge-lint-files') mergeLintFiles = true
    else if (option === '--watcher-tsconfig' && argv[0]) {
        watcherTsconfig = resolve(argv.shift())
    } else usage()
}
const [name, command, ...commandArgs] = argv
if (!/^[a-zA-Z0-9._-]+$/.test(name ?? '') || !command) usage()

// In merge mode the args after the first `--` are the caller's own files.
let baseArgs = commandArgs
let callerArgs = []
if (mergeLintFiles) {
    const marker = commandArgs.indexOf('--')
    if (marker >= 0) {
        baseArgs = commandArgs.slice(0, marker)
        callerArgs = commandArgs.slice(marker + 1).filter((arg) => arg !== '--')
    }
}
const ownFiles = callerArgs.map((file) => resolve(file))
const canMerge =
    mergeLintFiles &&
    ownFiles.length > 0 &&
    callerArgs.every((arg) => !arg.startsWith('-')) &&
    ownFiles.every((file) => existsSync(file))
const directArgs = [...baseArgs, ...callerArgs]

const nameDir = join(runRoot, name)
const requestsDir = join(nameDir, 'requests')
const runsDir = join(nameDir, 'runs')
const currentPath = join(nameDir, 'current.json')
const dispatchLockDir = join(nameDir, 'dispatch.lock')

function fingerprint() {
    const env = Object.entries(process.env)
        .filter(
            ([key]) =>
                (fingerprintEnvNames.has(key) ||
                    fingerprintEnvPrefixes.some((prefix) =>
                        key.startsWith(prefix),
                    )) &&
                !ignoredEnvPrefixes.some((prefix) => key.startsWith(prefix)),
        )
        .sort(([a], [b]) => a.localeCompare(b))
    return JSON.stringify({
        cwd: process.cwd(),
        command,
        args: canMerge ? baseArgs : directArgs,
        merge: canMerge,
        env,
    })
}

async function confirmFullCheck() {
    if (process.env.CI === 'true') return
    if (process.env.MEMEX_FULL_CHECK_CONFIRMED === '1') return

    const fullCommand = [command, ...directArgs].join(' ')
    const message = [
        '',
        `STOP: you are about to run a package-wide/full check: ${fullCommand}`,
        '',
        'Do not run this for routine edits, imports from already-installed libraries, localized UI changes, or small bug fixes.',
        'A full lint/check/build is only appropriate when the changes touch many systems or alter broad project wiring, such as:',
        '- shared public APIs or cross-workspace contracts',
        '- package/tsconfig/oxlint/build configuration',
        '- schema/generated-type changes',
        '- a refactor that intentionally spans multiple subsystems',
        '',
        'Use focused validation on only the files you touched instead:',
        '  pnpm run validate:touched <file-you-changed> [more-files...]',
        '  pnpm run lint:files <file-you-changed> [more-files...]',
        '',
        `Only if this is one of the rare broad-change cases, type "${confirmationText}" to continue.`,
        'For non-interactive runs, rerun with MEMEX_FULL_CHECK_CONFIRMED=1 and explain why focused validation is insufficient.',
        '',
    ].join('\n')

    if (!process.stdin.isTTY || !process.stdout.isTTY) {
        process.stderr.write(message)
        process.exit(2)
    }

    const rl = readline.createInterface({
        input: process.stdin,
        output: process.stdout,
    })
    try {
        const answer = await rl.question(message + '> ')
        if (answer.trim() !== confirmationText) {
            process.stderr.write('Full check cancelled.\n')
            process.exit(2)
        }
    } finally {
        rl.close()
    }
}

// Inside a shared run the parent run already holds the slot: a nested check
// runs its command directly.
function runDirectly() {
    return new Promise((resolveRun) => {
        const child = spawn(command, directArgs, {
            cwd: process.cwd(),
            env: process.env,
            stdio: 'inherit',
        })
        for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
            process.on(signal, () => child.kill(signal))
        }
        child.once('error', (error) => {
            process.stderr.write(`${error.message}\n`)
            resolveRun(1)
        })
        child.once('close', (code, signal) =>
            resolveRun(signal ? 1 : (code ?? 1)),
        )
    })
}

// Answers the check from a live tsc watcher of the same tsconfig. Returns
// null when there is no live watcher.
async function serveFromWatcher() {
    let announced = false
    while (true) {
        const status = readTscWatchStatus(watcherTsconfig)
        if (!status || !isAlive(status.pid)) {
            if (announced) {
                log(name, 'the tsc watcher stopped; running the check instead.')
            }
            return null
        }
        if (!announced) {
            log(
                name,
                `using the running tsc watcher (pid ${status.pid}) of ${watcherTsconfig}`,
            )
            announced = true
        }
        const finished = status.finishedAt !== null
        const startedAfterRequest = status.startedAt > requestedAt
        const idleSettled =
            finished &&
            now() >= Math.max(requestedAt, status.finishedAt) + watcherSettleMs
        if ((startedAfterRequest && finished) || idleSettled) {
            if (status.output) process.stdout.write(`${status.output}\n`)
            log(
                name,
                `${status.errorCount} error(s) in the watcher cycle that started ${clock(status.startedAt)}${startedAfterRequest ? ' (after your request)' : ' (no change since; the watcher is idle)'}.`,
            )
            return status.errorCount === 0 ? 0 : 2
        }
        await sleep(watcherPollMs)
    }
}

async function runState(runId) {
    const runDir = join(runsDir, runId)
    const result = await readJson(join(runDir, 'result.json'))
    if (result) return { runDir, result }
    const worker = await readJson(join(runDir, 'worker.json'))
    if (worker && isAlive(worker.pid)) return { runDir, result: null }
    // The worker writes its result before it exits.
    const finalResult = await readJson(join(runDir, 'result.json'))
    if (finalResult) return { runDir, result: finalResult }
    // The worker died without a result (or its dispatcher died before it
    // started): mark the run dead so its callers are served by a new run.
    const died = { died: true, exitCode: null, finishedAt: now() }
    await mkdir(runDir, { recursive: true })
    await writeJsonAtomic(join(runDir, 'result.json'), died)
    return { runDir, result: died }
}

async function readPendingRequests(startedAt) {
    const entries = await readdir(requestsDir).catch(() => [])
    const pending = []
    for (const entry of entries) {
        if (!entry.endsWith('.json')) continue
        const path = join(requestsDir, entry)
        const request = await readJson(path)
        if (!request) continue
        if (!isAlive(request.pid)) {
            await rm(path, { force: true })
            continue
        }
        if (request.requestedAt >= startedAt) continue
        if (request.runId) {
            const result = await readJson(
                join(runsDir, request.runId, 'result.json'),
            )
            if (!result?.died) continue
        }
        pending.push({ path, request })
    }
    return pending.sort((a, b) => a.request.requestedAt - b.request.requestedAt)
}

async function pruneRuns(activeRunId) {
    const entries = await readdir(runsDir).catch(() => [])
    for (const entry of entries) {
        if (entry === activeRunId) continue
        const result = await readJson(join(runsDir, entry, 'result.json'))
        if (result && now() - result.finishedAt > keepFinishedRunsMs) {
            await rm(join(runsDir, entry), { recursive: true, force: true })
        }
    }
}

const announcements = new Set()
function announceOnce(key, message) {
    if (announcements.has(key)) return
    announcements.add(key)
    log(name, message)
}

// Starts the next run when none is in progress and a slot is free. The run
// serves every waiting request with the fingerprint of the oldest one.
async function tryDispatch() {
    if (!(await tryLock(dispatchLockDir, { pid: process.pid }))) return
    try {
        const current = await readJson(currentPath)
        if (current) {
            const { result } = await runState(current.runId)
            if (!result) {
                if (current.startedAt < requestedAt) {
                    announceOnce(
                        'running',
                        `a run that started ${clock(current.startedAt)}, before your request, is in progress; waiting for it, then for the next run.`,
                    )
                }
                return
            }
        }
        const slotDir = await tryAcquireSlot({ pid: process.pid, name })
        if (!slotDir) {
            announceOnce(
                'slot',
                `waiting for a free heavy-check slot (limit ${slotLimit}, MEMEX_HEAVY_CHECK_CONCURRENCY).`,
            )
            return
        }
        let started = false
        try {
            const startedAt = now()
            const pending = await readPendingRequests(startedAt)
            if (pending.length === 0) return
            const served = pending.filter(
                ({ request }) =>
                    request.fingerprint === pending[0].request.fingerprint,
            )
            const first = served[0].request
            const runId = `${Math.floor(startedAt)}-${process.pid}`
            const runDir = join(runsDir, runId)
            await mkdir(runDir, { recursive: true })
            let args = first.args
            if (first.merge) {
                const files = [
                    ...new Set(served.flatMap(({ request }) => request.files)),
                ]
                args = [...first.args, '--format', 'json', ...files]
            }
            await writeJsonAtomic(join(runDir, 'meta.json'), {
                name,
                runId,
                startedAt,
                cwd: first.cwd,
                command: first.command,
                args,
                slotDir,
                served: served.map(({ request }) => request.id),
            })
            const worker = spawn(
                process.execPath,
                [import.meta.filename, '--worker', runDir],
                {
                    cwd: first.cwd,
                    detached: true,
                    stdio: 'ignore',
                    env: {
                        ...process.env,
                        MEMEX_SHARED_CHECK_RUN: name,
                        MEMEX_FULL_CHECK_CONFIRMED: '1',
                    },
                },
            )
            worker.unref()
            started = true
            await writeJsonAtomic(join(slotDir, 'owner.json'), {
                pid: worker.pid,
                name,
                runId,
            }).catch(() => {})
            await writeJsonAtomic(join(runDir, 'worker.json'), {
                pid: worker.pid,
            })
            await writeJsonAtomic(currentPath, { runId, startedAt })
            for (const { path, request } of served) {
                await writeJsonAtomic(path, { ...request, runId })
            }
            await pruneRuns(runId)
        } finally {
            if (!started) await rm(slotDir, { recursive: true, force: true })
        }
    } finally {
        await rm(dispatchLockDir, { recursive: true, force: true })
    }
}

async function deliverMergedLint(runDir, exitCode) {
    const report = await readJson(join(runDir, 'stdout.log'))
    if (!report) {
        await pump(join(runDir, 'stdout.log'), { offset: 0 }, process.stdout)
        return exitCode
    }
    const own = report.diagnostics
        .map((diagnostic) => ({
            ...diagnostic,
            path: resolve(diagnostic.filename),
        }))
        .filter(({ path }) =>
            ownFiles.some(
                (file) => path === file || path.startsWith(file + sep),
            ),
        )
    for (const { path, labels, severity, message, code, help } of own) {
        const { line, column } = labels[0]?.span ?? { line: 1, column: 1 }
        await writeChunk(
            process.stdout,
            `${relative(repoRoot, path)}:${line}:${column} ${severity} ${message} ${code ?? ''}${help ? `\n    ${help}` : ''}\n`,
        )
    }
    return own.some(({ severity }) => severity === 'error') ? 1 : 0
}

async function waitInQueue() {
    await mkdir(requestsDir, { recursive: true })
    await mkdir(runsDir, { recursive: true })
    const id = `${requestedAt.toFixed(3)}-${process.pid}`
    const requestPath = join(requestsDir, `${id}.json`)
    await writeJsonAtomic(requestPath, {
        id,
        pid: process.pid,
        requestedAt,
        fingerprint: fingerprint(),
        cwd: process.cwd(),
        command,
        args: canMerge ? baseArgs : directArgs,
        merge: canMerge,
        files: canMerge ? ownFiles : [],
    })
    for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
        process.once(signal, () => {
            rmSync(requestPath, { force: true })
            log(name, 'left the queue; the shared run goes on for the others.')
            process.exit(signal === 'SIGINT' ? 130 : 143)
        })
    }

    let streamedRunId = null
    let stdoutState = { offset: 0 }
    let stderrState = { offset: 0 }
    while (true) {
        const request = await readJson(requestPath)
        let runId = request?.runId ?? null
        let state = runId ? await runState(runId) : null
        if (state?.result?.died) {
            announceOnce(
                `died-${runId}`,
                'the run serving you stopped before it finished; you are queued for a new run.',
            )
            runId = null
            state = null
        }
        if (!runId) {
            await tryDispatch()
        } else {
            if (runId !== streamedRunId) {
                const meta = await readJson(join(state.runDir, 'meta.json'))
                log(
                    name,
                    `served by run ${runId}, started ${clock(meta.startedAt)} for ${meta.served.length} request(s).`,
                )
                streamedRunId = runId
                stdoutState = { offset: 0 }
                stderrState = { offset: 0 }
            }
            if (!canMerge) {
                await pump(
                    join(state.runDir, 'stdout.log'),
                    stdoutState,
                    process.stdout,
                )
            }
            await pump(
                join(state.runDir, 'stderr.log'),
                stderrState,
                process.stderr,
            )
            if (state.result) {
                const exitCode = canMerge
                    ? await deliverMergedLint(
                          state.runDir,
                          state.result.exitCode,
                      )
                    : state.result.exitCode
                await rm(requestPath, { force: true })
                return exitCode
            }
        }
        await sleep(pollMs)
    }
}

if (process.env.MEMEX_SHARED_CHECK_RUN) {
    process.exitCode = await runDirectly()
} else {
    if (!skipConfirmation) await confirmFullCheck()
    let exitCode = null
    if (watcherTsconfig) exitCode = await serveFromWatcher()
    if (exitCode === null) exitCode = await waitInQueue()
    process.exitCode = exitCode
}
