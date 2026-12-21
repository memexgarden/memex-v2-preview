import { spawn } from 'node:child_process'
import net from 'node:net'
import path from 'node:path'
import process from 'node:process'
import { setTimeout as delay } from 'node:timers/promises'
import { setTimeout } from 'node:timers'
import { fileURLToPath } from 'node:url'
import { resolveMemexWebPort } from './local-web-origin.mjs'
import { localDevelopmentEnvironment } from '../../server/launcher/config.mjs'

const scriptDir = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(scriptDir, '../..')
const LOCAL_BACKEND_STARTUP_TIMEOUT_MS = 300_000
const children = []
let isShuttingDown = false
const developmentEnvironment = {
    ...process.env,
    ...(await localDevelopmentEnvironment()),
}

function terminateChild(child, signal) {
    if (!child.pid || child.killed) {
        return
    }
    try {
        process.kill(-child.pid, signal)
    } catch {
        try {
            child.kill(signal)
        } catch {
            // ignore
        }
    }
}

function shutdown(code = 0) {
    if (isShuttingDown) {
        return
    }
    isShuttingDown = true

    for (const child of children) {
        terminateChild(child, 'SIGTERM')
    }

    setTimeout(() => {
        for (const child of children) {
            terminateChild(child, 'SIGKILL')
        }
        process.exit(code)
    }, 1000)
}

function spawnManagedProcess(label, command, args) {
    const child = spawn(command, args, {
        cwd: repoRoot,
        stdio: ['ignore', 'inherit', 'inherit'],
        detached: true,
        env: developmentEnvironment,
    })

    child.on('error', (error) => {
        if (isShuttingDown) {
            return
        }
        process.stderr.write(
            `[dev] ${label} failed to start: ${error.message}\n`,
        )
        shutdown(1)
    })

    child.on('exit', (code, signal) => {
        if (isShuttingDown) {
            return
        }
        const reason = signal ?? `exit code ${code ?? 'unknown'}`
        process.stderr.write(`[dev] ${label} stopped with ${reason}\n`)
        shutdown(code && code !== 0 ? code : 1)
    })

    children.push(child)
    return child
}

async function isPortListening(port, host = '127.0.0.1') {
    return new Promise((resolve) => {
        const socket = net.createConnection({ host, port })
        socket.setTimeout(500)
        socket.once('connect', () => {
            socket.destroy()
            resolve(true)
        })
        const resolveFalse = () => {
            socket.destroy()
            resolve(false)
        }
        socket.once('error', resolveFalse)
        socket.once('timeout', resolveFalse)
    })
}

function getChildExitReason(child) {
    if (child.signalCode !== null) {
        return `signal ${child.signalCode}`
    }
    if (child.exitCode !== null) {
        return `exit code ${child.exitCode}`
    }
    return null
}

async function waitForPort(
    port,
    label,
    child,
    timeoutMs = 60_000,
    stableAliveMs = 1_000,
) {
    const deadline = Date.now() + timeoutMs
    let rejectOnChildExit
    const childStopped = new Promise((_, reject) => {
        rejectOnChildExit = (code, signal) => {
            const reason = signal
                ? `signal ${signal}`
                : `exit code ${code ?? 'unknown'}`
            reject(new Error(`${label} stopped with ${reason}`))
        }
        child.once('exit', rejectOnChildExit)
    })

    try {
        // oxlint-disable-next-line eslint/no-unmodified-loop-condition -- isShuttingDown is mutated asynchronously by signal handlers while awaiting
        while (!isShuttingDown && Date.now() < deadline) {
            const exitReason = getChildExitReason(child)
            if (exitReason) {
                throw new Error(`${label} stopped with ${exitReason}`)
            }

            if (await isPortListening(port)) {
                await Promise.race([delay(stableAliveMs), childStopped])

                const stableExitReason = getChildExitReason(child)
                if (stableExitReason) {
                    throw new Error(`${label} stopped with ${stableExitReason}`)
                }

                if (!(await isPortListening(port))) {
                    throw new Error(
                        `${label} stopped listening on port ${port}`,
                    )
                }

                return
            }

            await Promise.race([delay(500), childStopped])
        }

        if (isShuttingDown) {
            throw new Error(`${label} readiness wait aborted during shutdown`)
        }

        throw new Error(`${label} did not become reachable on port ${port}`)
    } finally {
        child.off('exit', rejectOnChildExit)
    }
}

process.on('SIGINT', () => shutdown(0))
process.on('SIGTERM', () => shutdown(0))
process.on('SIGHUP', () => shutdown(0))

process.on('exit', () => {
    for (const child of children) {
        terminateChild(child, 'SIGTERM')
    }
})

try {
    const extensionAndBackend = spawnManagedProcess(
        'extension and local backend',
        'pnpm',
        ['run', 'dev:ext:local-backend'],
    )
    const gatewayPort = Number(process.env.MEMEX_PUBLIC_GATEWAY_PORT ?? 8787)
    await waitForPort(
        gatewayPort,
        'Extension and local backend',
        extensionAndBackend,
        LOCAL_BACKEND_STARTUP_TIMEOUT_MS,
    )

    if (!isShuttingDown) {
        const gateway = await globalThis.fetch(
            `http://127.0.0.1:${gatewayPort}/api/__health`,
            { signal: globalThis.AbortSignal.timeout(15_000) },
        )
        const status = await gateway.json()
        if (!gateway.ok || !status.ok || status.mode !== 'public-gateway') {
            throw new Error('The local Memex gateway is not ready.')
        }
        const webApp = spawnManagedProcess('web app', 'pnpm', [
            'run',
            'dev:web',
        ])
        const webPort = resolveMemexWebPort()
        await waitForPort(Number(webPort), 'Web app', webApp)
        const response = await globalThis.fetch(
            `http://localhost:${webPort}/`,
            {
                signal: globalThis.AbortSignal.timeout(
                    LOCAL_BACKEND_STARTUP_TIMEOUT_MS,
                ),
            },
        )
        if (!response.ok)
            throw new Error(`Preview returned HTTP ${response.status}`)
        process.stdout.write(
            `[dev] Web app ready at http://localhost:${webPort}/. Press Ctrl+C once to stop all development watchers.\n`,
        )
    }
} catch (error) {
    process.stderr.write(
        `[dev] ${error instanceof Error ? error.message : String(error)}\n`,
    )
    shutdown(1)
}
