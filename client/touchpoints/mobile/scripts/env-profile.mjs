import { existsSync, readFileSync } from 'fs'
import { resolve } from 'path'

export const PRODUCTION_ENV_PROFILE = 'production'
export const PRODUCTION_BACKEND_ENV_PROFILE = 'production-backend'
export const LOCAL_BACKEND_ENV_PROFILE = 'local-backend'

const PRODUCTION_ENV_FILES = ['.env.production', '.env.production.local']
const LOCAL_ENV_FILES = ['.env', '.env.local']

const parseEnvFile = (contents) => {
    const parsed = {}

    for (const line of contents.split(/\r?\n/u)) {
        const trimmed = line.trim()
        if (!trimmed || trimmed.startsWith('#')) {
            continue
        }

        const match = trimmed.match(
            /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/u,
        )
        if (!match) {
            continue
        }

        const [, key, rawValue] = match
        let value = rawValue

        if (
            (value.startsWith('"') && value.endsWith('"')) ||
            (value.startsWith("'") && value.endsWith("'"))
        ) {
            value = value.slice(1, -1)
        }

        parsed[key] = value.replace(/\\n/gu, '\n')
    }

    return parsed
}

const loadEnvFile = (filePath) => {
    if (!existsSync(filePath)) {
        return {}
    }

    return parseEnvFile(readFileSync(filePath, 'utf8'))
}

const isLocalHostname = (hostname) =>
    hostname === '127.0.0.1' ||
    hostname === 'localhost' ||
    hostname === '0.0.0.0' ||
    hostname === '[::1]'

const normalizeLocalBackendHost = (host) => {
    const trimmed = host?.trim()
    if (!trimmed) {
        return null
    }

    try {
        const parsed = new URL(
            trimmed.includes('://') ? trimmed : `http://${trimmed}`,
        )
        return parsed.hostname || null
    } catch {
        return trimmed.split(':')[0]?.trim() || null
    }
}

const rewriteLocalUrlHost = (url, host) => {
    if (!url || !host) {
        return url
    }

    try {
        const parsed = new URL(url)
        if (isLocalHostname(parsed.hostname)) {
            parsed.hostname = host
        }
        return parsed.toString()
    } catch {
        return url
    }
}

export const withEnvProfile = ({ env, cwd, profile }) => {
    if (
        profile !== PRODUCTION_ENV_PROFILE &&
        profile !== PRODUCTION_BACKEND_ENV_PROFILE &&
        profile !== LOCAL_BACKEND_ENV_PROFILE
    ) {
        return env
    }

    const nextEnv = {
        ...env,
        NODE_ENV:
            profile === PRODUCTION_BACKEND_ENV_PROFILE
                ? 'development'
                : 'production',
        EXPO_NO_DOTENV: '1',
    }

    if (profile === LOCAL_BACKEND_ENV_PROFILE) {
        nextEnv.NODE_ENV = 'development'
        delete nextEnv.EXPO_PUBLIC_MEMEX_PUBLIC_ORIGIN
        nextEnv.EXPO_PUBLIC_USE_PRODUCTION_BACKEND = '0'
    }

    if (profile === PRODUCTION_BACKEND_ENV_PROFILE) {
        nextEnv.EXPO_PUBLIC_USE_PRODUCTION_BACKEND = '1'
    }

    const envFiles =
        profile === LOCAL_BACKEND_ENV_PROFILE
            ? LOCAL_ENV_FILES
            : PRODUCTION_ENV_FILES

    for (const envFile of envFiles) {
        Object.assign(nextEnv, loadEnvFile(resolve(cwd, envFile)))
    }

    if (env.MEMEX_PUBLIC_ORIGIN?.trim()) {
        nextEnv.MEMEX_PUBLIC_ORIGIN = env.MEMEX_PUBLIC_ORIGIN.trim()
    }
    if (env.EXPO_PUBLIC_MEMEX_PUBLISHABLE_KEY?.trim()) {
        nextEnv.EXPO_PUBLIC_MEMEX_PUBLISHABLE_KEY =
            env.EXPO_PUBLIC_MEMEX_PUBLISHABLE_KEY.trim()
    }

    if (profile === LOCAL_BACKEND_ENV_PROFILE) {
        nextEnv.EXPO_PUBLIC_USE_PRODUCTION_BACKEND = '0'
        const localBackendHost = normalizeLocalBackendHost(
            nextEnv.MOBILE_LOCAL_BACKEND_HOST ??
                nextEnv.EXPO_PUBLIC_MOBILE_LOCAL_BACKEND_HOST,
        )

        if (localBackendHost) {
            nextEnv.EXPO_PUBLIC_MEMEX_PUBLIC_ORIGIN = rewriteLocalUrlHost(
                nextEnv.EXPO_PUBLIC_MEMEX_PUBLIC_ORIGIN,
                localBackendHost,
            )
        }
    }

    return nextEnv
}
