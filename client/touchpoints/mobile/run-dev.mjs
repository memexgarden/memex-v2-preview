import { spawn, spawnSync } from 'child_process'
import { resolve, dirname } from 'path'
import { fileURLToPath } from 'url'
import { stripVTControlCharacters } from 'node:util'
import {
    PRODUCTION_BACKEND_ENV_PROFILE,
    withEnvProfile,
} from './scripts/env-profile.mjs'
import { withMobileBuildResourceLimits } from './scripts/build-resource-limits.mjs'

const __dirname = dirname(fileURLToPath(import.meta.url))
const repoRoot = resolve(__dirname, '../../..')

function forwardExpoOutput(stream, write, onLine) {
    let bufferedOutput = ''

    stream.setEncoding('utf8')
    stream.on('data', (chunk) => {
        write(chunk)
        bufferedOutput += chunk

        const lines = bufferedOutput.split(/\r?\n/)
        bufferedOutput = lines.pop() ?? ''

        for (const line of lines) {
            onLine(line)
        }
    })
}

function createIosAutoOpenFallback() {
    let latestUrl = null
    let latestDeviceName = null
    let didFallback = false

    const resolveBootedDeviceId = () => {
        if (!latestDeviceName) {
            return 'booted'
        }

        const result = spawnSync(
            'xcrun',
            ['simctl', 'list', 'devices', 'booted', '--json'],
            {
                encoding: 'utf8',
                shell: false,
            },
        )

        if (result.status !== 0) {
            return 'booted'
        }

        try {
            const devicesByRuntime = JSON.parse(result.stdout).devices ?? {}
            for (const devices of Object.values(devicesByRuntime)) {
                const matchingDevice = devices.find(
                    (device) =>
                        device.name === latestDeviceName &&
                        device.state === 'Booted',
                )
                if (matchingDevice?.udid) {
                    return matchingDevice.udid
                }
            }
        } catch {
            return 'booted'
        }

        return 'booted'
    }

    const maybeOpenWithSimctl = () => {
        if (didFallback || !latestUrl) {
            return
        }

        didFallback = true
        const destination = resolveBootedDeviceId()

        process.stderr.write(
            `\nExpo iOS auto-open failed; retrying with simctl openurl on ${destination}.\n`,
        )

        const simctl = spawn(
            'xcrun',
            ['simctl', 'openurl', destination, latestUrl],
            {
                stdio: 'inherit',
                shell: false,
            },
        )

        simctl.on('exit', (code) => {
            if (code && destination !== 'booted') {
                spawn('xcrun', ['simctl', 'openurl', 'booted', latestUrl], {
                    stdio: 'inherit',
                    shell: false,
                })
            }
        })
    }

    return (line) => {
        const normalizedLine = stripVTControlCharacters(line)
        const openingMatch = normalizedLine.match(/^› Opening (\S+) on (.+)$/)
        if (openingMatch) {
            latestUrl = openingMatch[1]
            latestDeviceName = openingMatch[2]
            didFallback = false
            return
        }

        if (
            normalizedLine.includes('osascript') &&
            normalizedLine.includes('System Events') &&
            normalizedLine.includes('Simulator')
        ) {
            maybeOpenWithSimctl()
        }
    }
}

function createIosAutoOpenFromMetro() {
    let didOpen = false

    return (line) => {
        if (didOpen) {
            return
        }
        const metroUrl = stripVTControlCharacters(line).match(
            /\b(?:Waiting on|Metro:)\s+((?:https?:\/\/|memex:\/\/expo-development-client\/)\S+)/i,
        )?.[1]
        if (!metroUrl) {
            return
        }

        const devClientUrl = metroUrl.startsWith('memex://')
            ? metroUrl
            : `memex://expo-development-client/?url=${encodeURIComponent(metroUrl)}`

        didOpen = true
        process.stderr.write(
            `Opening iOS dev client with simctl: ${devClientUrl}\n`,
        )
        spawn('xcrun', ['simctl', 'openurl', 'booted', devClientUrl], {
            stdio: 'inherit',
            shell: false,
        })
    }
}

async function main() {
    const args = process.argv.slice(2)
    const useProductionBackend = args.includes('--production-backend')
    const expoArgs = args.filter((arg) => arg !== '--production-backend')
    const shouldOpenIosWithSimctl = expoArgs.includes('--ios')
    const normalizedExpoArgs = shouldOpenIosWithSimctl
        ? expoArgs.filter((arg) => arg !== '--ios')
        : expoArgs
    const isNativeLaunch = expoArgs.some(
        (arg) => arg === '--ios' || arg === '--android',
    )
    const startArgs = [
        'start',
        ...(isNativeLaunch &&
        !normalizedExpoArgs.includes('--dev-client') &&
        !normalizedExpoArgs.includes('--go')
            ? ['--dev-client']
            : []),
        ...normalizedExpoArgs,
    ]
    const env = withMobileBuildResourceLimits(
        withEnvProfile({
            env: { ...process.env },
            cwd: __dirname,
            profile: useProductionBackend
                ? PRODUCTION_BACKEND_ENV_PROFILE
                : null,
        }),
    )

    let isCleaningUp = false
    let checker = null
    let linter = null

    const cleanup = (code = 0) => {
        if (isCleaningUp) {
            return
        }

        isCleaningUp = true
        for (const child of [expo, checker, linter]) {
            try {
                child?.kill()
            } catch {
                // ignore
            }
        }
        process.exit(code)
    }

    const expo = spawn('npm', ['exec', 'expo', '--', ...startArgs], {
        stdio: ['inherit', 'pipe', 'pipe'],
        shell: false,
        env,
    })
    const handleExpoLine = shouldOpenIosWithSimctl
        ? createIosAutoOpenFromMetro()
        : createIosAutoOpenFallback()
    forwardExpoOutput(
        expo.stdout,
        process.stdout.write.bind(process.stdout),
        handleExpoLine,
    )
    forwardExpoOutput(
        expo.stderr,
        process.stderr.write.bind(process.stderr),
        handleExpoLine,
    )
    expo.on('exit', (code) => {
        if (isCleaningUp) {
            return
        }

        process.stderr.write(
            `Expo dev server exited with code ${code ?? 'unknown'}; stopping mobile dev watchers.\n`,
        )
        cleanup(code || 1)
    })

    checker = spawn(
        process.execPath,
        [
            resolve(repoRoot, 'scripts/checks/tsc-watch-reporter.mjs'),
            '--project',
            resolve(__dirname, 'tsconfig.checker.json'),
        ],
        {
            stdio: 'inherit',
            shell: false,
            // A soft limit for the Go GC of tsc 7. A mobile check peaks at
            // ~2.5 GB live; without it the watcher idles at ~4.1 GB, with it
            // at ~1–2 GB, and a check takes as long. Below the live peak
            // (2 GiB) a check takes twice as long.
            env: { ...env, GOMEMLIMIT: env.GOMEMLIMIT ?? '3GiB' },
        },
    )

    linter = spawn(
        process.execPath,
        [
            resolve(repoRoot, 'scripts/dev/lint-on-save.mjs'),
            '--watch',
            'app',
            '--watch',
            'src',
            '--ext',
            'ts,tsx',
            '--',
            resolve(repoRoot, 'node_modules/.bin/oxlint'),
        ],
        {
            cwd: __dirname,
            stdio: 'inherit',
            shell: false,
            env,
        },
    )

    process.on('SIGINT', () => cleanup(0))
    process.on('SIGTERM', () => cleanup(0))
}

main()
