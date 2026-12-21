import { rewriteSystemPathForOAuthCallback } from './auth-callback-routing'
import type { WelcomeScreenSearchParams } from '../types'

const ROOT_ROUTE = '/'
const SHARE_PAYLOAD_PATTERN = /^[^/?#]+=.+$/
const EXPO_DEVELOPMENT_CLIENT_HOST = 'expo-development-client'
export const ANDROID_INITIAL_SHARE_INTENT_PATH = '/?dataUrl=memexShareKey'

export interface MobileAppLinkEvent {
    path: string
    initial: boolean
}

export interface MobileAppLinkEnvironment {
    platform: string
    /** Read only for the launch link on Android. */
    hasPendingShareIntent(): boolean
}

function isExpoDevelopmentClientLaunch(path: string): boolean {
    if (!path) {
        return false
    }

    try {
        const parsed = path.includes('://')
            ? new URL(path)
            : new URL(path, 'memex://')

        return (
            parsed.protocol === 'memex:' &&
            parsed.hostname === EXPO_DEVELOPMENT_CLIENT_HOST
        )
    } catch {
        return false
    }
}

function isLegacySharePayload(value: string): boolean {
    return SHARE_PAYLOAD_PATTERN.test(value)
}

function normalizeLegacySharePath(path: string): string {
    if (!path) {
        return ROOT_ROUTE
    }

    try {
        const parsed = path.includes('://')
            ? new URL(path)
            : new URL(path, 'memex://')

        const host = parsed.host
        const pathname = parsed.pathname

        if (isLegacySharePayload(host) && (!pathname || pathname === '/')) {
            const query = parsed.search
                ? `${host}&${parsed.search.slice(1)}`
                : host
            return `/?${query}${parsed.hash || ''}`
        }
    } catch {
        // Check for a legacy share payload before returning the original path.
    }

    const trimmedPath = path.startsWith('/') ? path.slice(1) : path
    if (isLegacySharePayload(trimmedPath)) {
        return `/?${trimmedPath}`
    }

    return path
}

/** Rewrites an OS link into the app path whose query the welcome screen reads. */
export function redirectMobileAppSystemPath(
    event: MobileAppLinkEvent,
    environment: MobileAppLinkEnvironment,
): string {
    if (
        event.initial &&
        environment.platform === 'android' &&
        environment.hasPendingShareIntent()
    ) {
        return ANDROID_INITIAL_SHARE_INTENT_PATH
    }

    if (isExpoDevelopmentClientLaunch(event.path)) {
        return ROOT_ROUTE
    }

    return (
        rewriteSystemPathForOAuthCallback(event.path) ??
        normalizeLegacySharePath(event.path)
    )
}

/** Query params of an app path, read as expo-router's `useLocalSearchParams` did. */
export function parseMobileAppLinkSearchParams(
    path: string,
): WelcomeScreenSearchParams {
    const queryStart = path.indexOf('?')
    const hashStart = path.indexOf('#')
    if (queryStart === -1 || (hashStart !== -1 && hashStart < queryStart)) {
        return {}
    }
    const query = path.slice(
        queryStart + 1,
        hashStart === -1 ? undefined : hashStart,
    )
    const searchParams = new URLSearchParams(query)
    const params: Record<string, string | string[]> = {}
    for (const name of new Set(searchParams.keys())) {
        const values = searchParams.getAll(name)
        const [firstValue] = values
        params[name] =
            values.length === 1 && firstValue !== undefined
                ? firstValue
                : values
    }
    return params
}
