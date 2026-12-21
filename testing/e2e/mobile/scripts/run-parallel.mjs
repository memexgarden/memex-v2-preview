#!/usr/bin/env node
// Runs the native mobile suite on iOS and Android at the same time: the iOS
// tests split into one shard per simulator (`e2e run --shard i/n`), Android
// on one emulator, each platform against its own namespace and app build
// (testing/e2e/mobile/scripts/build-app.mjs <namespace> <platform>).
//
// Usage:
//   node testing/e2e/mobile/scripts/run-parallel.mjs \
//     --ios <namespace>:<udid>[,<udid>...] \
//     --android <namespace>:<serial> [--android-avd <avd>] \
//     [any further e2e run flags and test paths]
//
// Either platform can be left out. --android-avd boots that AVD headless,
// and silent (-no-audio) on <serial>'s port (emulator-5556 → port 5556),
// or adopts it when it already runs there, and stops it afterwards. Use an AVD of its own (one AVD runs once at a time)
// without the Play Store (a Play image updates its apps after a cold boot
// and the first app installs time out); without
// it the emulator must already run. Every device gets its own agent-device
// daemon under .cache/e2e/agent-device/<device id> (see
// local-device-provider.ts), stopped when the run ends.
//
// Before the tests start, the emulator must be ready, not only booted:
// sys.boot_completed is 1, and `adb shell echo` and the package manager
// answer within ADB_CALL_MS. Right after boot_completed the system is still
// settling and adb calls can take longer than the e2e engine's 10 s adb
// budget. The wait fails with the last unmet condition after
// ANDROID_READY_MS. Then Chrome is set up for tests (prepareChrome).
//
// Pre-boot during setup (the emulator keeps running for the later run):
//   node testing/e2e/mobile/scripts/run-parallel.mjs --boot-only \
//     --android <namespace>:<serial> --android-avd <avd>
//
// Output per job: testing/e2e/.artifacts/mobile-<namespace>-<platform>[-<i>of<n>]/
// (report.json, junit.xml, report.md) and its full log next to it as run.log.

import { execFileSync, spawn } from 'node:child_process'
import { createWriteStream, existsSync, mkdirSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const repoRoot = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../../../..',
)
const stateRoot = '.cache/e2e/agent-device'
const e2eBin = path.join(repoRoot, 'node_modules/.bin/e2e')
const agentDeviceBin = path.join(repoRoot, 'node_modules/.bin/agent-device')

function usage(message) {
    if (message) console.error(message)
    console.error(
        'Usage: run-parallel.mjs --ios <ns>:<udid>[,<udid>...] --android <ns>:<serial> [--android-avd <avd>] [e2e run flags] [paths]',
    )
    process.exit(2)
}

const args = process.argv.slice(2)
function takeOption(name) {
    const index = args.indexOf(name)
    if (index === -1) return undefined
    const value = args[index + 1]
    if (!value || value.startsWith('--')) usage(`${name} needs a value.`)
    args.splice(index, 2)
    return value
}
function parseTarget(name) {
    const value = takeOption(name)
    if (!value) return undefined
    const [namespace, devices] = value.split(':')
    if (!namespace || !devices) usage(`${name} takes <namespace>:<device>.`)
    return { namespace, devices: devices.split(',').filter(Boolean) }
}

const ios = parseTarget('--ios')
const android = parseTarget('--android')
const androidAvd = takeOption('--android-avd')
const bootOnlyIndex = args.indexOf('--boot-only')
const bootOnly = bootOnlyIndex !== -1
if (bootOnly) args.splice(bootOnlyIndex, 1)
const passThrough = args
if (!ios && !android) usage('Name --ios, --android or both.')
if (android && android.devices.length !== 1) {
    usage('--android takes one emulator serial.')
}
if (bootOnly && (!android || !androidAvd || ios || passThrough.length)) {
    usage('--boot-only takes only --android <ns>:<serial> --android-avd <avd>.')
}
if (passThrough.includes('--shard') || passThrough.includes('--output')) {
    usage('The script sets --shard and --output itself.')
}

function appPath(namespace, platform) {
    const file = path.join(
        repoRoot,
        '.cache/e2e',
        `${namespace}-app`,
        platform,
        platform === 'ios' ? 'Memex.app' : 'memex.apk',
    )
    if (!existsSync(file)) {
        usage(
            `${file} is missing: node testing/e2e/mobile/scripts/build-app.mjs ${namespace} ${platform}`,
        )
    }
    return file
}

const jobs = []
if (ios && !bootOnly) {
    const total = ios.devices.length
    ios.devices.forEach((udid, index) => {
        const shard = total > 1 ? `${index + 1}/${total}` : undefined
        jobs.push({
            label: shard ? `ios ${shard}` : 'ios',
            namespace: ios.namespace,
            platform: 'ios',
            device: udid,
            appId: 'garden.memex.go.main',
            appPath: appPath(ios.namespace, 'ios'),
            output: `testing/e2e/.artifacts/mobile-${ios.namespace}-ios${shard ? `-${index + 1}of${total}` : ''}`,
            shard,
        })
    })
}
if (android && !bootOnly) {
    jobs.push({
        label: 'android',
        namespace: android.namespace,
        platform: 'android',
        device: android.devices[0],
        appId: 'garden.memex.mobile',
        appPath: appPath(android.namespace, 'android'),
        output: `testing/e2e/.artifacts/mobile-${android.namespace}-android`,
    })
}

const children = new Set()
let emulator
function stopAll(signal) {
    for (const child of children) child.kill(signal)
}
process.on('SIGINT', () => stopAll('SIGINT'))
process.on('SIGTERM', () => stopAll('SIGTERM'))

// Half the e2e engine's 10 s adb budget, so a ready emulator has headroom.
const ADB_CALL_MS = 5_000
const ANDROID_READY_MS = 240_000

function adb(serial, ...rest) {
    return execFileSync('adb', ['-s', serial, ...rest], {
        encoding: 'utf8',
        timeout: ADB_CALL_MS,
        stdio: ['ignore', 'pipe', 'pipe'],
    }).trim()
}

/** The first unmet readiness condition, or undefined when ready. */
function androidNotReady(serial) {
    try {
        if (adb(serial, 'shell', 'getprop', 'sys.boot_completed') !== '1') {
            return 'sys.boot_completed is not 1'
        }
        if (adb(serial, 'shell', 'echo', 'ready') !== 'ready') {
            return 'adb shell echo did not answer'
        }
        if (!adb(serial, 'shell', 'pm', 'path', 'android').startsWith('package:')) {
            return 'the package manager does not answer'
        }
        return undefined
    } catch (error) {
        return error.code === 'ETIMEDOUT'
            ? `an adb call took longer than ${ADB_CALL_MS} ms`
            : String(error.stderr || error.message).trim().split('\n')[0]
    }
}

function androidIsRunning(serial) {
    try {
        adb(serial, 'get-state')
        return true
    } catch {
        return false // not listed by adb
    }
}

async function bootAndroid(serial, avd) {
    const port = /^emulator-(\d+)$/.exec(serial)?.[1]
    if (!port) usage(`--android-avd needs an emulator-<port> serial, got ${serial}.`)
    let exited = false
    if (androidIsRunning(serial)) {
        console.log(`[android] ${serial} already runs; waiting until it is ready`)
    } else {
        const sdk =
            process.env.ANDROID_HOME ??
            process.env.ANDROID_SDK_ROOT ??
            path.join(process.env.HOME ?? '', 'Library/Android/sdk')
        console.log(`[android] booting ${avd} on ${serial}`)
        emulator = spawn(
            path.join(sdk, 'emulator/emulator'),
            [
                '-avd',
                avd,
                '-port',
                port,
                '-no-window',
                '-no-audio',
                '-no-boot-anim',
                '-no-snapshot-save',
            ],
            // A pre-boot leaves the emulator running after this script exits.
            { stdio: 'ignore', detached: bootOnly },
        )
        if (bootOnly) emulator.unref()
        emulator.on('exit', () => {
            exited = true
        })
    }
    const started = Date.now()
    let problem = androidNotReady(serial)
    while (problem) {
        if (exited) throw new Error(`The emulator for ${avd} exited before it was ready.`)
        if (Date.now() - started > ANDROID_READY_MS) {
            throw new Error(
                `${serial} was not ready after ${ANDROID_READY_MS / 1000} s: ${problem}.`,
            )
        }
        await new Promise((resolve) => setTimeout(resolve, 1_000))
        problem = androidNotReady(serial)
    }
    console.log(
        `[android] ${serial} ready in ${Math.round((Date.now() - started) / 1000)} s`,
    )
    prepareChrome(serial)
}

// Share scenarios start in Chrome. On an AVD whose Chrome never ran, its
// first-run screens and notification prompt cover the page. Chrome reads
// /data/local/tmp/chrome-command-line on debuggable images (emulators).
function prepareChrome(serial) {
    adb(
        serial,
        'shell',
        'echo "_ --disable-fre --no-default-browser-check --no-first-run" > /data/local/tmp/chrome-command-line',
    )
    adb(serial, 'shell', 'pm', 'grant', 'com.android.chrome', 'android.permission.POST_NOTIFICATIONS')
    adb(serial, 'shell', 'am', 'force-stop', 'com.android.chrome')
}

function run(job) {
    const outputDir = path.join(repoRoot, job.output)
    mkdirSync(outputDir, { recursive: true })
    const log = createWriteStream(path.join(outputDir, 'run.log'))
    const runArgs = [
        'run',
        '--config',
        'e2e.mobile.config.ts',
        '--output',
        job.output,
        ...(job.shard ? ['--shard', job.shard, '--pass-with-no-tests'] : []),
        ...passThrough,
    ]
    const child = spawn(e2eBin, runArgs, {
        cwd: repoRoot,
        env: {
            ...process.env,
            E2E_NAMESPACE: job.namespace,
            E2E_MOBILE_PLATFORM: job.platform,
            E2E_MOBILE_PROVIDER: 'testing/e2e/mobile/local-device-provider.ts',
            E2E_MOBILE_APP_ID: job.appId,
            E2E_MOBILE_APP_PATH: job.appPath,
            E2E_MOBILE_DEVICE_ID: job.device,
            E2E_MOBILE_AGENT_DEVICE_STATE_ROOT: stateRoot,
        },
        stdio: ['ignore', 'pipe', 'pipe'],
    })
    children.add(child)
    const started = Date.now()
    for (const stream of [child.stdout, child.stderr]) {
        let pending = ''
        stream.on('data', (chunk) => {
            log.write(chunk)
            pending += chunk.toString()
            const lines = pending.split('\n')
            pending = lines.pop() ?? ''
            for (const line of lines) console.log(`[${job.label}] ${line}`)
        })
    }
    return new Promise((resolve) => {
        child.on('exit', (code, signal) => {
            children.delete(child)
            log.end()
            const seconds = Math.round((Date.now() - started) / 1000)
            resolve({ job, code: code ?? (signal ? 1 : 0), seconds })
        })
    })
}

if (bootOnly) {
    try {
        await bootAndroid(android.devices[0], androidAvd)
    } catch (error) {
        console.error(`[android] ${error.message}`)
        if (emulator) emulator.kill('SIGTERM')
        process.exit(1)
    }
    process.exit(0)
}

let results = []
try {
    if (android && androidAvd) await bootAndroid(android.devices[0], androidAvd)
    results = await Promise.all(jobs.map(run))
} finally {
    for (const job of jobs) {
        const stateDir = path.join(repoRoot, stateRoot, job.device)
        if (!existsSync(stateDir)) continue
        try {
            execFileSync(agentDeviceBin, ['daemon', 'stop', '--state-dir', stateDir], {
                stdio: 'ignore',
            })
        } catch {
            console.error(`[${job.label}] could not stop the daemon in ${stateDir}`)
        }
    }
    if (android && androidAvd) {
        try {
            adb(android.devices[0], 'emu', 'kill')
        } catch {
            emulator?.kill('SIGTERM')
        }
    }
}

for (const { job, code, seconds } of results) {
    console.log(
        `[mobile-parallel] ${job.label} (${job.namespace}, ${job.device}): ${code === 0 ? 'passed' : `failed (${code})`} in ${seconds} s → ${job.output}`,
    )
}
process.exit(results.some((result) => result.code !== 0) ? 1 : 0)
