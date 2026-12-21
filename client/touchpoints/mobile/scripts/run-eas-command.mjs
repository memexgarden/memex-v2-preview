import { spawn, spawnSync } from 'child_process'
import { dirname } from 'path'
import { fileURLToPath } from 'url'
import { PRODUCTION_ENV_PROFILE, withEnvProfile } from './env-profile.mjs'
import { withMobileBuildResourceLimits } from './build-resource-limits.mjs'

const __dirname = dirname(fileURLToPath(import.meta.url))
const projectRoot = dirname(__dirname)

const args = process.argv.slice(2)
const rawEasArgs = args.filter((arg) => arg !== '--production-env')
const productionUpdate = isProductionUpdate(rawEasArgs)
const useProductionEnv = args.includes('--production-env') || productionUpdate

function getOptionValue(argsToCheck, optionName) {
    const optionIndex = argsToCheck.indexOf(optionName)
    if (optionIndex !== -1) {
        return argsToCheck[optionIndex + 1]
    }

    const inlinePrefix = `${optionName}=`
    return argsToCheck
        .find((arg) => arg.startsWith(inlinePrefix))
        ?.slice(inlinePrefix.length)
}

function isProductionUpdate(argsToCheck) {
    if (argsToCheck[0] !== 'update') {
        return false
    }

    return (
        getOptionValue(argsToCheck, '--branch') === 'production' ||
        getOptionValue(argsToCheck, '--channel') === 'production'
    )
}

function isLocalOrPrivateHostname(hostname) {
    const normalizedHostname = hostname
        .trim()
        .replace(/^\[(.*)\]$/, '$1')
        .toLowerCase()

    if (
        normalizedHostname === 'localhost' ||
        normalizedHostname === '0.0.0.0' ||
        normalizedHostname === '::1' ||
        normalizedHostname.endsWith('.local') ||
        normalizedHostname.startsWith('127.') ||
        normalizedHostname.startsWith('10.') ||
        normalizedHostname.startsWith('192.168.')
    ) {
        return true
    }

    const private172Match = normalizedHostname.match(/^172\.(\d{1,3})\./)
    if (!private172Match) {
        return false
    }

    const secondOctet = Number(private172Match[1])
    return secondOctet >= 16 && secondOctet <= 31
}

function assertProductionUpdateEnvironment(argsToCheck, envToCheck) {
    if (!productionUpdate) {
        return
    }

    if (getOptionValue(argsToCheck, '--environment') !== 'production') {
        throw new Error(
            'Production EAS updates must use the EAS production environment.',
        )
    }

    if (envToCheck.EXPO_PUBLIC_USE_PRODUCTION_BACKEND !== '1') {
        throw new Error(
            'Production EAS updates require EXPO_PUBLIC_USE_PRODUCTION_BACKEND=1.',
        )
    }

    for (const localHostVariable of [
        'MOBILE_LOCAL_BACKEND_HOST',
        'EXPO_PUBLIC_MOBILE_LOCAL_BACKEND_HOST',
    ]) {
        if (envToCheck[localHostVariable]?.trim()) {
            throw new Error(
                `Production EAS updates cannot set ${localHostVariable}.`,
            )
        }
    }

    const configuredOrigin =
        envToCheck.MEMEX_PUBLIC_ORIGIN?.trim() ||
        envToCheck.EXPO_PUBLIC_MEMEX_PUBLIC_ORIGIN?.trim()
    if (!configuredOrigin) {
        return
    }

    let parsedOrigin
    try {
        parsedOrigin = new URL(configuredOrigin)
    } catch {
        throw new Error(
            'Production EAS updates require a valid MEMEX_PUBLIC_ORIGIN URL.',
        )
    }

    if (
        parsedOrigin.protocol !== 'https:' ||
        isLocalOrPrivateHostname(parsedOrigin.hostname)
    ) {
        throw new Error(
            'Production EAS updates require a non-local HTTPS public origin.',
        )
    }
}

function withDefaultUpdateEnvironment(argsToCheck) {
    if (
        argsToCheck[0] !== 'update' ||
        argsToCheck.includes('--environment') ||
        getOptionValue(argsToCheck, '--environment') !== undefined
    ) {
        return argsToCheck
    }

    return [...argsToCheck, '--environment', 'production']
}

const easArgs = withDefaultUpdateEnvironment(rawEasArgs)
const easPlatform = resolveEasPlatform(easArgs)

function isAndroidBuild(argsToCheck) {
    return (
        argsToCheck.includes('build') &&
        argsToCheck.includes('--platform') &&
        argsToCheck[argsToCheck.indexOf('--platform') + 1] === 'android'
    )
}

function resolveEasPlatform(argsToCheck) {
    const platformArgIndex = argsToCheck.indexOf('--platform')
    if (platformArgIndex === -1) {
        return null
    }

    const platform = argsToCheck[platformArgIndex + 1]
    return platform === 'android' || platform === 'ios' ? platform : null
}

function resolveMacOsJavaHome(version) {
    const result = spawnSync('/usr/libexec/java_home', ['-v', version], {
        encoding: 'utf8',
    })

    if (result.status !== 0) {
        return null
    }

    const javaHome = result.stdout.trim()
    return javaHome.length > 0 ? javaHome : null
}

function withAndroidJavaEnv(baseEnv) {
    if (process.platform !== 'darwin' || !isAndroidBuild(easArgs)) {
        return baseEnv
    }

    const supportedJavaHome =
        resolveMacOsJavaHome('17') ?? resolveMacOsJavaHome('21')

    if (!supportedJavaHome) {
        return baseEnv
    }

    return {
        ...baseEnv,
        JAVA_HOME: supportedJavaHome,
        PATH: `${supportedJavaHome}/bin:${baseEnv.PATH ?? ''}`,
    }
}

const env = withMobileBuildResourceLimits(
    withEnvProfile({
        env: {
            ...withAndroidJavaEnv(process.env),
            ...(easPlatform
                ? {
                      EXPO_MOBILE_APP_PLATFORM: easPlatform,
                  }
                : {}),
            EAS_BUILD_NO_EXPO_GO_WARNING:
                process.env.EAS_BUILD_NO_EXPO_GO_WARNING ?? 'true',
            LANG: 'en_US.UTF-8',
            LC_ALL: 'en_US.UTF-8',
        },
        cwd: projectRoot,
        profile: useProductionEnv ? PRODUCTION_ENV_PROFILE : null,
    }),
)

assertProductionUpdateEnvironment(easArgs, env)

const child = spawn('pnpm', ['dlx', 'eas-cli@latest', ...easArgs], {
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
