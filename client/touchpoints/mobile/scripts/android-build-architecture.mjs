import { execFileSync } from 'child_process'

const gradleArchitecturesProperty =
    'ORG_GRADLE_PROJECT_reactNativeArchitectures'

function getRequestedDevice(expoArgs) {
    const inlineDeviceArgument = expoArgs.find((arg) =>
        arg.startsWith('--device='),
    )
    if (inlineDeviceArgument) {
        return inlineDeviceArgument.slice('--device='.length)
    }

    const deviceArgumentIndex = expoArgs.findIndex(
        (arg) => arg === '--device' || arg === '-d',
    )
    if (deviceArgumentIndex === -1) {
        return null
    }

    const deviceArgument = expoArgs[deviceArgumentIndex + 1]

    return deviceArgument?.startsWith('-') ? null : deviceArgument
}

function runAdb(args) {
    try {
        return execFileSync('adb', args, {
            encoding: 'utf8',
            stdio: ['ignore', 'pipe', 'ignore'],
        })
    } catch {
        return ''
    }
}

function getConnectedDevices() {
    return runAdb(['devices', '-l'])
        .split('\n')
        .map((line) => {
            const [id, status, ...details] = line.trim().split(/\s+/)
            const model = details
                .find((detail) => detail.startsWith('model:'))
                ?.slice('model:'.length)

            return { id, status, model }
        })
        .filter((device) => device.status === 'device')
}

function getTargetDevice(expoArgs) {
    const devices = getConnectedDevices()
    const requestedDevice = getRequestedDevice(expoArgs)

    if (requestedDevice) {
        return devices.find(
            (device) =>
                device.id === requestedDevice || device.model === requestedDevice,
        )
    }

    return devices.length === 1 ? devices[0] : null
}

function getDeviceArchitecture(device) {
    const architecture = runAdb([
        '-s',
        device.id,
        'shell',
        'getprop',
        'ro.product.cpu.abi',
    ]).trim()

    return /^[A-Za-z0-9_-]+$/.test(architecture) ? architecture : null
}

export function withLocalAndroidBuildArchitecture(env, expoArgs) {
    if (
        !expoArgs.includes('run:android') ||
        env[gradleArchitecturesProperty]
    ) {
        return env
    }

    const targetDevice = getTargetDevice(expoArgs)
    const architecture = targetDevice && getDeviceArchitecture(targetDevice)

    return architecture
        ? {
              ...env,
              [gradleArchitecturesProperty]: architecture,
          }
        : env
}
