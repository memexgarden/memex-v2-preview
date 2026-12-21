import { spawn } from 'node:child_process'

const restartDelayMs = 5_000
let stopping = false
let serverProcess = null
let operationsProcess = null
let operationsRestartTimer = null

export function isSelfHostedOpsEnabled(env = process.env) {
    const explicit = env.MEMEX_ENABLE_SELF_HOSTED_OPS?.trim().toLowerCase()
    if (explicit === 'false' || explicit === '0') return false
    if (explicit === 'true' || explicit === '1') return true
    const managed = env.MEMEX_MANAGED_DEPLOYMENT?.trim().toLowerCase()
    if (managed === 'false' || managed === '0') return false
    return true
}

function start(command, args) {
    return spawn(command, args, {
        env: process.env,
        stdio: 'inherit',
    })
}

function stopProcess(child, signal) {
    if (child && child.exitCode === null && child.signalCode === null) {
        child.kill(signal)
    }
}

function startOperations() {
    if (stopping) return
    const runnerEntrypoint =
        process.env.MEMEX_OPS_RUNNER_ENTRYPOINT?.trim() ||
        '/opt/memex/ops/runner.mjs'
    operationsProcess = start(process.execPath, [runnerEntrypoint])
    operationsProcess.once('exit', (code, signal) => {
        operationsProcess = null
        if (stopping) return
        process.stderr.write(
            `[memex-ops] Operations runner exited (${signal ?? code}); restarting\n`,
        )
        operationsRestartTimer = setTimeout(startOperations, restartDelayMs)
    })
}

function stop(signal = 'SIGTERM') {
    if (stopping) return
    stopping = true
    if (operationsRestartTimer) clearTimeout(operationsRestartTimer)
    stopProcess(operationsProcess, signal)
    stopProcess(serverProcess, signal)
}

function main() {
    for (const signal of ['SIGINT', 'SIGTERM']) {
        process.once(signal, () => stop(signal))
    }

    const serverEntrypoint =
        process.env.MEMEX_SERVER_ENTRYPOINT?.trim() ||
        '/opt/memex/runtime/server.js'
    serverProcess = start(process.execPath, [serverEntrypoint])
    serverProcess.once('exit', (code, signal) => {
        stop()
        process.exitCode = code ?? (signal ? 1 : 0)
    })

    if (isSelfHostedOpsEnabled(process.env)) {
        startOperations()
    } else {
        process.stdout.write(
            '[memex-ops] Self-hosted operations runner disabled; running memex-server without backup/self-update loop\n',
        )
    }
}

// True through a symlinked install root too (/opt/memex/current).
if (import.meta.main) {
    main()
}
