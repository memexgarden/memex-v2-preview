import { execFileSync, spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import process from 'node:process'
import { setTimeout } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { localDevelopmentEnvironment } from '../../server/launcher/config.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(__dirname, '../..')
const gatewayPort = Number(process.env.MEMEX_PUBLIC_GATEWAY_PORT ?? 8787)
const LOCAL_FUNCTIONS_STARTUP_TIMEOUT_MS = 180_000

function parseEnvFileValue(filePath, key) {
    try {
        const text = readFileSync(filePath, 'utf8')
        const match = text.match(new RegExp(`^${key}=(.*)$`, 'm'))
        return match?.[1]?.trim() ?? ''
    } catch {
        return ''
    }
}

function getAppPublicOrigin() {
    return (
        process.env.VITE_MEMEX_PUBLIC_ORIGIN?.trim() ||
        parseEnvFileValue(
            path.join(repoRoot, 'client/.env.local'),
            'VITE_MEMEX_PUBLIC_ORIGIN',
        ) ||
        parseEnvFileValue(
            path.join(repoRoot, 'client/.env'),
            'VITE_MEMEX_PUBLIC_ORIGIN',
        ) ||
        `http://localhost:${gatewayPort}`
    )
}

function isLocalPublicOrigin(url) {
    return /127\.0\.0\.1|localhost|10\.0\.2\.2|0\.0\.0\.0/.test(url)
}

function isPortListening(port, host = '127.0.0.1') {
    return new Promise((resolve) => {
        const socket = net.connect({ port, host })
        socket.once('connect', () => {
            socket.destroy()
            resolve(true)
        })
        socket.once('error', () => resolve(false))
        socket.setTimeout(750, () => {
            socket.destroy()
            resolve(false)
        })
    })
}

function listProcessCommands() {
    try {
        return execFileSync('ps', ['-axo', 'command'], {
            cwd: repoRoot,
            encoding: 'utf8',
        })
    } catch {
        return ''
    }
}

function hasProcess(commandList, pattern) {
    return commandList.includes(pattern)
}

function runCommandToCompletion(command, args, label) {
    const child = spawn(command, args, {
        cwd: repoRoot,
        stdio: 'inherit',
        shell: true,
        env: process.env,
    })

    return new Promise((resolve, reject) => {
        child.on('error', reject)
        child.on('exit', (code) => {
            const exitCode = code ?? 1
            if (exitCode === 0) {
                resolve()
                return
            }

            reject(new Error(`${label} exited with code ${exitCode}`))
        })
    })
}

async function waitForPort(port, host, label) {
    const deadline = Date.now() + 30_000

    while (Date.now() < deadline) {
        if (await isPortListening(port, host)) {
            return
        }

        await setTimeout(500)
    }

    throw new Error(`${label} did not become reachable on ${host}:${port}`)
}

async function waitForLocalBackendServices(localEnvironment) {
    const deadline = Date.now() + LOCAL_FUNCTIONS_STARTUP_TIMEOUT_MS
    const checks = [
        `${localEnvironment.AUTH_ORIGIN || 'http://127.0.0.1:9999'}/api/v1/auth/health`,
        `${localEnvironment.STORAGE_ORIGIN || 'http://127.0.0.1:8083'}/healthz`,
        `${localEnvironment.ALWAYS_ON_FUNCTIONS_ORIGIN || 'http://127.0.0.1:18081'}/ping`,
        `${localEnvironment.SERVERLESS_FUNCTIONS_ORIGIN || 'http://127.0.0.1:8085'}/ping`,
    ]

    while (Date.now() < deadline) {
        const results = await Promise.all(
            checks.map(async (url) => {
                try {
                    const response = await globalThis.fetch(url, {
                        signal: globalThis.AbortSignal.timeout(1_000),
                    })
                    await response.arrayBuffer()
                    return response.ok
                } catch {
                    return false
                }
            }),
        )
        if (results.every(Boolean)) {
            return
        }

        await setTimeout(500)
    }

    throw new Error('local Memex backend services did not become ready')
}

function spawnManagedProcess(command, args, label, env = process.env) {
    const child = spawn(command, args, {
        cwd: repoRoot,
        stdio: 'inherit',
        shell: true,
        detached: true,
        env,
    })

    child.on('exit', (code, signal) => {
        if (signal || code === 0) {
            return
        }
        process.stderr.write(`${label} exited with code ${code}\n`)
        process.exit(code ?? 1)
    })

    return child
}

function terminateManagedProcess(child, signal) {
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

function terminateManagedProcesses(children, signal) {
    for (const child of children) {
        terminateManagedProcess(child, signal)
    }
}

async function cleanupManagedProcesses(children) {
    terminateManagedProcesses(children, 'SIGTERM')
    await setTimeout(1000)
    terminateManagedProcesses(children, 'SIGKILL')
}

async function ensureLocalBackendProcesses(managedChildren) {
    await runCommandToCompletion(
        'pnpm',
        ['--filter', 'server', 'run', 'serve'],
        'local backend startup',
    )
    const localEnvironment = await localDevelopmentEnvironment()
    Object.assign(process.env, localEnvironment)
    const processCommands = listProcessCommands()
    if (
        process.env.MEMEX_LAUNCHER_ISOLATED_ENV === 'true' ||
        !hasProcess(processCommands, 'scripts/dev/watch-prepare-functions.mjs')
    ) {
        managedChildren.push(
            spawnManagedProcess(
                'pnpm',
                ['--filter', 'server', 'run', 'dev:watch'],
                'local backend watchers',
            ),
        )
    }
    await waitForLocalBackendServices(localEnvironment)
}

async function main() {
    const managedChildren = []
    let isCleaningUp = false

    const cleanup = () => {
        if (isCleaningUp) {
            return
        }
        isCleaningUp = true
        terminateManagedProcesses(managedChildren, 'SIGTERM')
        globalThis
            .setTimeout(() => {
                terminateManagedProcesses(managedChildren, 'SIGKILL')
                process.exit(0)
            }, 1000)
            .unref()
    }

    process.on('SIGINT', cleanup)
    process.on('SIGTERM', cleanup)
    process.on('SIGHUP', cleanup)

    process.on('exit', () => {
        for (const child of managedChildren) {
            terminateManagedProcess(child, 'SIGTERM')
        }
    })

    try {
        const publicOrigin = getAppPublicOrigin()

        if (isLocalPublicOrigin(publicOrigin)) {
            await ensureLocalBackendProcesses(managedChildren)
            if (isCleaningUp) return
            if (!(await isPortListening(gatewayPort))) {
                managedChildren.push(
                    spawnManagedProcess(
                        process.execPath,
                        ['scripts/dev/run-dev-viewer-proxy.mjs'],
                        'local Memex gateway',
                    ),
                )
                await waitForPort(
                    gatewayPort,
                    '127.0.0.1',
                    'local Memex gateway',
                )
            }
        }

        if (isCleaningUp) return
        const extensionDev = spawnManagedProcess(
            'pnpm',
            ['--filter', 'client', 'run', 'dev:with-options'],
            'app dev',
            {
                ...process.env,
                VITE_MEMEX_PUBLIC_ORIGIN: publicOrigin,
            },
        )
        managedChildren.push(extensionDev)
    } catch (error) {
        await cleanupManagedProcesses(managedChildren)
        process.stderr.write(
            `[dev] ${error instanceof Error ? error.message : String(error)}\n`,
        )
        process.exitCode = 1
    }
}

await main()
