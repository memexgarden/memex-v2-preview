/**
 * Local device provider for native black-box runs on this machine.
 *
 * Leases one iOS simulator (by UDID) or Android emulator (by serial) that the
 * machine's own agent-device daemon drives. The device is named by
 * `E2E_MOBILE_DEVICE_ID`; without it, iOS uses the first booted iPhone
 * simulator. A simulator the provider boots itself is shut down again on
 * release; a device that was already running is left as it was.
 *
 * Android emulators reach the Mac's `localhost` only through `adb reverse`,
 * so the provider forwards the E2E namespace's web and API ports
 * (`E2E_NAMESPACE`).
 *
 * Several runs at once (iOS shards, iOS next to Android): every run names its
 * agent-device session after the target (`e2e-ios-0`), so two runs on one
 * daemon would share a session. With `E2E_MOBILE_AGENT_DEVICE_STATE_ROOT`
 * set, each device gets its own daemon under `<root>/<device id>` (the
 * `stateDir` of the lease), so runs on different devices never meet. Without
 * it, the machine's default daemon (`~/.agent-device`) drives the device.
 */
import type { DeviceLease, DeviceProvider } from '@e2e-dev/mobile'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import path from 'node:path'

interface LocalLease extends DeviceLease {
    bootedByProvider: boolean
    platform: 'ios' | 'android'
    reversedPorts: string[]
}

interface SimctlDevice {
    udid: string
    name: string
    state: string
    isAvailable: boolean
}

function simulators(): SimctlDevice[] {
    const listing = execFileSync('xcrun', ['simctl', 'list', 'devices', '-j'], {
        encoding: 'utf8',
    })
    const { devices } = JSON.parse(listing) as {
        devices: Record<string, SimctlDevice[]>
    }
    return Object.values(devices).flat()
}

/** The lease's agent-device client: its own daemon per device when a state root is set. */
function deviceClient(
    request: {
        env: Readonly<Record<string, string | undefined>>
        projectRoot: string
    },
    deviceId: string,
): { stateDir?: string } {
    const root = request.env.E2E_MOBILE_AGENT_DEVICE_STATE_ROOT?.trim()
    if (!root) return {}
    return { stateDir: path.resolve(request.projectRoot, root, deviceId) }
}

/**
 * Keeps a leased simulator quiet on the Mac: turns off keyboard clicks (the
 * only sound the scenarios make: typing into sign-in and search fields) in
 * the simulator's own Sounds settings. simctl and agent-device have no
 * volume or mute control for a simulator, so media audio is not covered;
 * the scenarios open no audio or video.
 */
function muteSimulator(udid: string): void {
    execFileSync('xcrun', [
        'simctl',
        'spawn',
        udid,
        'defaults',
        'write',
        'com.apple.preferences.sounds',
        'keyboard',
        '-bool',
        'NO',
    ])
}

function namespacePorts(projectRoot: string, namespace: string): string[] {
    const file = path.join(
        projectRoot,
        '.cache/e2e',
        namespace,
        'namespace.json',
    )
    const stack = JSON.parse(readFileSync(file, 'utf8')) as {
        baseUrl: string
        apiUrl: string
    }
    return [
        ...new Set([new URL(stack.baseUrl).port, new URL(stack.apiUrl).port]),
    ]
}

const provider: DeviceProvider = {
    name: 'local-device',
    async acquire(request): Promise<LocalLease> {
        if (request.slots > 1) {
            throw new Error(
                'The local provider drives one device; run with one worker.',
            )
        }
        const wanted = request.env.E2E_MOBILE_DEVICE_ID?.trim()
        if (request.platform === 'ios') {
            const all = simulators()
            const device = wanted
                ? all.find((candidate) => candidate.udid === wanted)
                : all.find(
                      (candidate) =>
                          candidate.state === 'Booted' &&
                          candidate.name.includes('iPhone'),
                  )
            if (!device) {
                throw new Error(
                    wanted
                        ? `No simulator with UDID ${wanted}.`
                        : 'No booted iPhone simulator; set E2E_MOBILE_DEVICE_ID to a simulator UDID.',
                )
            }
            const bootedByProvider = device.state !== 'Booted'
            if (bootedByProvider) {
                request.log(`booting ${device.name}`)
                execFileSync(
                    'xcrun',
                    ['simctl', 'bootstatus', device.udid, '-b'],
                    {
                        stdio: 'ignore',
                    },
                )
            }
            muteSimulator(device.udid)
            return {
                id: device.udid,
                deviceId: device.udid,
                client: deviceClient(request, device.udid),
                bootedByProvider,
                platform: 'ios',
                reversedPorts: [],
            }
        }

        if (!wanted) {
            throw new Error(
                'Set E2E_MOBILE_DEVICE_ID to the emulator serial (adb devices).',
            )
        }
        const namespace = request.env.E2E_NAMESPACE?.trim()
        const ports = namespace
            ? namespacePorts(request.projectRoot, namespace)
            : []
        for (const port of ports) {
            execFileSync('adb', [
                '-s',
                wanted,
                'reverse',
                `tcp:${port}`,
                `tcp:${port}`,
            ])
        }
        return {
            id: wanted,
            deviceId: wanted,
            client: deviceClient(request, wanted),
            bootedByProvider: false,
            platform: 'android',
            reversedPorts: ports,
        }
    },
    async release(lease) {
        const local = lease as LocalLease
        if (local.platform === 'android') {
            for (const port of local.reversedPorts) {
                execFileSync('adb', [
                    '-s',
                    local.id,
                    'reverse',
                    '--remove',
                    `tcp:${port}`,
                ])
            }
            return
        }
        if (local.bootedByProvider) {
            execFileSync('xcrun', ['simctl', 'shutdown', local.id])
        }
    },
}

export default provider
