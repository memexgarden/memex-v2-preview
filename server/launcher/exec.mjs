import { Buffer } from 'node:buffer'
import { assertRuntimeAccess } from './service-access.mjs'
import { writeSync } from 'node:fs'
import process from 'node:process'
import {
    assertServicePortsAvailable,
    buildChildEnv,
    detectSocketActivationFds,
} from './supervisor.mjs'

const SHELL_ENV_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*$/
const MAX_SAFE_SOCKET_ACTIVATION_FDS = 5

const EXEC_INTERNAL_VALUE_FLAGS = new Set([
    'exec-plan-fd',
    'exec-pid',
    'node-bin',
])
const EXEC_INTERNAL_BOOL_FLAGS = new Set(['foreground', 'no-deps'])

export function shellQuote(value) {
    const str = String(value)
    if (str.includes('\0')) {
        throw new Error(
            'Cannot build exec plan: value contains a NUL byte which cannot be passed via exec.',
        )
    }
    return `'${str.replace(/'/g, "'\\''")}'`
}

export function isValidShellEnvName(name) {
    return typeof name === 'string' && SHELL_ENV_NAME_RE.test(name)
}

export function writeAllSync(fd, content) {
    const buf = Buffer.from(content, 'utf8')
    let offset = 0
    while (offset < buf.length) {
        const written = writeSync(fd, buf, offset, buf.length - offset)
        if (written <= 0) {
            throw new Error(
                `Short write while writing exec plan to fd ${fd} (${offset}/${buf.length} bytes written).`,
            )
        }
        offset += written
    }
}

export function stripExecInternalArgs(rawArgs, valueFlags) {
    const forwarded = []
    let skippedTarget = false
    for (let i = 0; i < rawArgs.length; i += 1) {
        const arg = rawArgs[i]
        if (!arg.startsWith('--')) {
            if (!skippedTarget) {
                skippedTarget = true
                continue
            }
            forwarded.push(arg)
            continue
        }
        const eq = arg.indexOf('=')
        const name = eq === -1 ? arg.slice(2) : arg.slice(2, eq)
        if (EXEC_INTERNAL_VALUE_FLAGS.has(name)) {
            if (eq === -1 && i + 1 < rawArgs.length) {
                i += 1
            }
            continue
        }
        if (EXEC_INTERNAL_BOOL_FLAGS.has(name)) {
            continue
        }
        forwarded.push(arg)
        if (eq === -1 && valueFlags.has(name) && i + 1 < rawArgs.length) {
            i += 1
            forwarded.push(rawArgs[i])
        }
    }
    return forwarded
}

export function formatExecScript({
    command,
    args = [],
    cwd = null,
    baseEnv = process.env,
    targetEnv = null,
    socketActivationFds = 0,
}) {
    if (typeof command !== 'string' || command.length === 0) {
        throw new Error('Cannot build exec plan: resolved command is empty.')
    }
    const lines = []
    if (targetEnv !== null) {
        for (const key of Object.keys(baseEnv)) {
            const hasTarget = Object.prototype.hasOwnProperty.call(
                targetEnv,
                key,
            )
            if (!hasTarget || targetEnv[key] === undefined) {
                if (isValidShellEnvName(key)) {
                    lines.push(`unset ${key}`)
                }
            }
        }
        for (const [key, rawValue] of Object.entries(targetEnv)) {
            if (rawValue === undefined) continue
            const value = String(rawValue)
            if (
                Object.prototype.hasOwnProperty.call(baseEnv, key) &&
                baseEnv[key] === value
            ) {
                continue
            }
            if (!isValidShellEnvName(key)) {
                throw new Error(
                    `Cannot build exec plan: invalid POSIX environment variable name "${key}".`,
                )
            }
            lines.push(`export ${key}=${shellQuote(value)}`)
        }
    }
    if (socketActivationFds > 0) {
        lines.push('export LISTEN_PID="$$"')
    }
    if (cwd) {
        lines.push(`cd -- ${shellQuote(cwd)} || exit 1`)
    }
    const argv = [command, ...args].map(shellQuote).join(' ')
    lines.push(`exec ${argv}`)
    return `${lines.join('\n')}\n`
}

export async function prepareServiceExecPlan({
    config,
    service,
    rawTarget,
    forwardedArgs = [],
    execPid = process.pid,
    cliPath,
    log = (line) => process.stdout.write(`[launcher] ${line}\n`),
}) {
    // Services with a runtime sidecar (e.g. Postgres PITR pgBackRest backup loop
    // on Railway) require the foreground supervisor to run alongside the child.
    if (typeof service.sidecar === 'function') {
        log(
            `Service "${service.name}" defines a runtime sidecar; handing off to supervised foreground path.`,
        )
        return formatExecScript({
            command: process.execPath,
            args: [
                cliPath,
                'start',
                rawTarget,
                ...forwardedArgs,
                '--foreground',
                '--no-deps',
            ],
            cwd: process.cwd(),
            targetEnv: null,
            socketActivationFds: 0,
        })
    }

    const inheritedEnv = { ...process.env }
    const socketActivationFds = detectSocketActivationFds(inheritedEnv, execPid)
    if (socketActivationFds > MAX_SAFE_SOCKET_ACTIVATION_FDS) {
        throw new Error(
            `Cannot exec "${service.name}": LISTEN_FDS=${socketActivationFds} exceeds wrapper limit (${MAX_SAFE_SOCKET_ACTIVATION_FDS}) and would collide with wrapper fds 8/9.`,
        )
    }

    if (socketActivationFds === 0) {
        await assertServicePortsAvailable(service, config)
    }
    if (service.beforeStart) {
        await service.beforeStart()
    }

    const childEnv = buildChildEnv(service.env)
    assertRuntimeAccess(service.name, childEnv)
    const command = service.command
    const args = Array.isArray(service.args) ? service.args : []
    const cwd = service.cwd ?? config.repoRoot

    log(
        `Execing "${service.name}" directly (${command}${socketActivationFds > 0 ? `, socket-activated fds=${socketActivationFds}` : ''}).`,
    )

    return formatExecScript({
        command,
        args,
        cwd,
        baseEnv: inheritedEnv,
        targetEnv: childEnv,
        socketActivationFds,
    })
}
