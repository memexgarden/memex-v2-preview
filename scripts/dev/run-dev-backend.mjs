import { spawn } from 'child_process'
import process from 'node:process'

const childProcesses = []
let isShuttingDown = false
const profile = resolveProfile(process.argv.slice(2))

function resolveProfile(args) {
    const profileArgIndex = args.indexOf('--profile')
    if (profileArgIndex !== -1) {
        const profileArg = args[profileArgIndex + 1]
        if (!profileArg) {
            throw new Error('Expected a profile after --profile')
        }
        return profileArg
    }

    return process.env.MEMEX_BACKEND_DEV_PROFILE || 'backend'
}

function getBackendDevScript() {
    switch (profile) {
        case 'backend':
            return 'dev'
        case 'railway':
            return 'dev:railway'
        case 'viewer':
            return 'dev'
        default:
            throw new Error(
                `Unknown backend dev profile "${profile}". Expected backend, railway, or viewer.`,
            )
    }
}

function spawnChild(label, command, args) {
    const child = spawn(command, args, {
        stdio: 'inherit',
        shell: true,
        env: {
            ...process.env,
            MEMEX_BACKEND_DEV_PROFILE: profile,
        },
    })

    child.on('exit', (code, signal) => {
        if (isShuttingDown) {
            return
        }

        if (code && code !== 0) {
            process.stderr.write(`[${label}] exited with code ${code}\n`)
            shutdown(code)
            return
        }

        if (signal) {
            process.stderr.write(`[${label}] exited with signal ${signal}\n`)
            shutdown(1)
        }
    })

    childProcesses.push(child)
    return child
}

function shutdown(code = 0) {
    isShuttingDown = true
    for (const child of childProcesses) {
        child.kill()
    }
    process.exit(code)
}

spawnChild('backend', 'pnpm', [
    '--filter',
    'server',
    'run',
    getBackendDevScript(),
])

if (profile === 'viewer') {
    spawnChild('viewer-proxy', 'pnpm', ['run', 'dev:viewer-proxy'])
}

process.on('SIGINT', () => shutdown(0))
process.on('SIGTERM', () => shutdown(0))
