import { spawn } from 'child_process'
import { dirname } from 'path'
import { fileURLToPath } from 'url'
import { networkInterfaces } from 'os'
import {
    LOCAL_BACKEND_ENV_PROFILE,
    PRODUCTION_BACKEND_ENV_PROFILE,
    withEnvProfile,
} from './env-profile.mjs'
import { withLocalAndroidBuildArchitecture } from './android-build-architecture.mjs'
import { withMobileBuildResourceLimits } from './build-resource-limits.mjs'

const __dirname = dirname(fileURLToPath(import.meta.url))
const projectRoot = dirname(__dirname)

const args = process.argv.slice(2)
const useProductionBackend = args.includes('--production-backend')
const useLocalBackend = args.includes('--local-backend')
const expoArgs = args.filter(
    (arg) => arg !== '--production-backend' && arg !== '--local-backend',
)
const targetsPhysicalDevice = expoArgs.some(
    (arg) => arg === '--device' || arg === '-d' || arg.startsWith('--device='),
)
const expoPlatform = resolveExpoPlatform(expoArgs)

function resolveExpoPlatform(argsToCheck) {
    if (argsToCheck.includes('run:android')) {
        return 'android'
    }
    if (argsToCheck.includes('run:ios')) {
        return 'ios'
    }

    return null
}

function getLocalNetworkHost() {
    const interfaces = networkInterfaces()
    for (const entries of Object.values(interfaces)) {
        for (const entry of entries ?? []) {
            if (
                entry.family === 'IPv4' &&
                !entry.internal &&
                !entry.address.startsWith('169.254.')
            ) {
                return entry.address
            }
        }
    }

    return null
}

const envOverrides =
    useLocalBackend && targetsPhysicalDevice
        ? {
              ...process.env,
              MOBILE_LOCAL_BACKEND_HOST:
                  process.env.MOBILE_LOCAL_BACKEND_HOST ??
                  getLocalNetworkHost() ??
                  '',
          }
        : process.env
const env = withLocalAndroidBuildArchitecture(
    withMobileBuildResourceLimits(
        withEnvProfile({
            env: {
                ...envOverrides,
                ...(expoPlatform
                    ? {
                          EXPO_MOBILE_APP_PLATFORM: expoPlatform,
                      }
                    : {}),
            },
            cwd: projectRoot,
            profile: useProductionBackend
                ? PRODUCTION_BACKEND_ENV_PROFILE
                : useLocalBackend
                  ? LOCAL_BACKEND_ENV_PROFILE
                  : null,
        }),
    ),
    expoArgs,
)

const child = spawn('pnpm', ['exec', 'expo', ...expoArgs], {
    cwd: projectRoot,
    env,
    shell: false,
    stdio: 'inherit',
})

child.on('exit', (code, signal) => {
    if (signal) {
        process.kill(process.pid, signal)
        return
    }

    process.exit(code ?? 0)
})
