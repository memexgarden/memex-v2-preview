import { spawn } from 'node:child_process'
import { createWriteStream } from 'node:fs'
import { readFile, rm } from 'node:fs/promises'
import process from 'node:process'
import { setTimeout as delay } from 'node:timers/promises'
import { privateWrite } from './config.mjs'

const specPath = process.argv[2]
if (!specPath) {
    process.stderr.write('Usage: node watchdog.mjs <spec.json>\n')
    process.exit(1)
}

const spec = JSON.parse(await readFile(specPath, 'utf8'))
const baseRestartDelayMs = Math.max(250, Number(spec.restartDelayMs ?? 1_000))
const maxRestartDelayMs = 5_000
const stopSignal = spec.stopSignal ?? 'SIGTERM'
// Listening sockets the supervisor bound and handed to this watchdog as fds
// 3.. . The watchdog never accepts on them; it keeps them open across child
// restarts (like a systemd socket unit), so connections wait in the kernel
// backlog while the child restarts.
const listenFdCount = Number.isInteger(spec.listenFdCount)
    ? spec.listenFdCount
    : 0
const listenFds = Array.from({ length: listenFdCount }, (_, index) => 3 + index)

let stopping = false
let activeChild = null
let restartCount = 0

async function openLogStream() {
    const stream = createWriteStream(spec.logPath, { flags: 'a', mode: 0o600 })
    await new Promise((resolve, reject) => {
        stream.once('open', resolve)
        stream.once('error', reject)
    })
    return stream
}

async function appendLogLine(line) {
    const stream = await openLogStream()
    stream.write(`${line}\n`)
    stream.end()
}

async function writePidRecord(childPid) {
    const record = {
        name: spec.name,
        pid: childPid,
        supervisorPid: process.pid,
        port: spec.port ?? null,
        command: spec.command,
        args: spec.args,
        logPath: spec.logPath,
        startedAt: new Date().toISOString(),
        restartCount,
    }
    await privateWrite(spec.pidFile, `${JSON.stringify(record, null, 2)}\n`)
}

async function stopActiveChild() {
    const child = activeChild
    if (!child || child.exitCode !== null) return
    try {
        child.kill(stopSignal)
    } catch {
        return
    }
    const deadline = Date.now() + 10_000
    while (Date.now() < deadline && child.exitCode === null) {
        await delay(100)
    }
    if (child.exitCode === null) {
        try {
            child.kill('SIGKILL')
        } catch {
            // Child already exited.
        }
    }
}

async function shutdown() {
    if (stopping) return
    stopping = true
    await stopActiveChild()
    await rm(spec.pidFile, { force: true }).catch(() => {})
    await rm(specPath, { force: true }).catch(() => {})
    process.exit(0)
}

process.once('SIGTERM', () => void shutdown())
process.once('SIGINT', () => void shutdown())

let currentDelayMs = baseRestartDelayMs

// oxlint-disable-next-line eslint/no-unmodified-loop-condition -- stopping is mutated asynchronously by SIGTERM/SIGINT shutdown() while awaiting
while (!stopping) {
    const startedAt = Date.now()
    const outStream = await openLogStream()
    const child =
        listenFdCount > 0
            ? spawn(
                  '/bin/sh',
                  [
                      '-c',
                      `export LISTEN_FDS=${listenFdCount}; export LISTEN_PID=$$; exec "$@"`,
                      '--',
                      spec.command,
                      ...spec.args,
                  ],
                  {
                      cwd: spec.cwd,
                      env: { ...process.env, ...spec.env },
                      stdio: ['ignore', outStream, outStream, ...listenFds],
                  },
              )
            : spawn(spec.command, spec.args, {
                  cwd: spec.cwd,
                  env: { ...process.env, ...spec.env },
                  stdio: ['ignore', outStream, outStream],
              })
    activeChild = child
    outStream.close()

    const childOutcome = new Promise((resolve) => {
        child.once('exit', (exitCode, exitSignal) =>
            resolve({ code: exitCode, signal: exitSignal }),
        )
        child.once('error', (error) => {
            void appendLogLine(
                `[watchdog] ${spec.name} spawn error: ${error.message}`,
            )
            resolve({ code: 1, signal: null })
        })
    })
    if (child.pid !== undefined) {
        await writePidRecord(child.pid)
    }
    const { code, signal } = await childOutcome
    activeChild = null

    if (stopping) break

    const uptimeMs = Date.now() - startedAt
    if (uptimeMs >= 5_000) {
        currentDelayMs = baseRestartDelayMs
    } else {
        currentDelayMs = Math.min(currentDelayMs * 2, maxRestartDelayMs)
    }
    restartCount += 1
    await appendLogLine(
        code === 0 && !signal && listenFdCount > 0
            ? `[watchdog] ${spec.name} exited cleanly (idle restart); restarting in ${currentDelayMs}ms with its listening sockets held (restart #${restartCount})`
            : `[watchdog] ${spec.name} exited unexpectedly (code=${code}, signal=${signal}); restarting in ${currentDelayMs}ms (attempt #${restartCount})`,
    ).catch(() => {})
    await delay(currentDelayMs)
}
