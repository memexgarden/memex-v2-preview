import type { AuthSessionPayload } from '@app/common/features/auth/services/types'
import { DEFAULT_LOCAL_MEMEX_WEB_APP_ORIGIN } from '@app/common/features/self-hosting/endpoints'

export const OBSIDIAN_SIDEBAR_BRIDGE_VERSION = 1
export const OBSIDIAN_SIDEBAR_DASHBOARD_PATH = '/dashboard'
import {
    OBSIDIAN_SIDEBAR_HOST_QUERY_PARAM,
    OBSIDIAN_SIDEBAR_HOST_QUERY_VALUE,
    isObsidianHostedDashboard,
} from './hosted-dashboard'
export {
    OBSIDIAN_SIDEBAR_HOST_QUERY_PARAM,
    OBSIDIAN_SIDEBAR_HOST_QUERY_VALUE,
    isObsidianHostedDashboard,
} from './hosted-dashboard'
export const OBSIDIAN_OAUTH_CALLBACK_URL = 'obsidian://memex-auth'
const DEFAULT_OBSIDIAN_SIDEBAR_DEV_BASE_URL = DEFAULT_LOCAL_MEMEX_WEB_APP_ORIGIN
const DEFAULT_OBSIDIAN_SIDEBAR_PROD_BASE_URL = 'https://memex.garden'

export interface ObsidianSidebarBridgeFeatureFlags {
    localMarkdownRendering: boolean
    localEditorDropHandling: boolean
    localInlineSearchRendering: boolean
}

export interface MemexHostInitMessage {
    type: 'memex:host:init'
    bridgeVersion: number
    theme: 'light' | 'dark'
    baseUrl: string
    hostEnvironment: 'obsidian'
    featureFlags: ObsidianSidebarBridgeFeatureFlags
}

export interface MemexHostAuthSessionMessage {
    type: 'memex:host:auth-session'
    bridgeVersion: number
    session: AuthSessionPayload | null
}

export interface MemexHostEventMessage {
    type: 'memex:host:event'
    bridgeVersion: number
    event:
        | {
              type: 'themeChanged'
              theme: 'light' | 'dark'
          }
        | {
              type: 'openSearchNotes'
              contentEntityId: string
              title: string
          }
}

export type MemexSidebarHostMessage =
    | MemexHostInitMessage
    | MemexHostAuthSessionMessage
    | MemexHostEventMessage

export interface MemexIframeReadyMessage {
    type: 'memex:iframe:ready'
    bridgeVersion: number
}

export interface MemexIframeRequestAuthMessage {
    type: 'memex:iframe:request-auth'
    bridgeVersion: number
}

export interface MemexIframeOpenExternalUrlMessage {
    type: 'memex:iframe:open-external-url'
    bridgeVersion: number
    url: string
}

export interface MemexIframeNativeActionMessage {
    type: 'memex:iframe:native-action'
    bridgeVersion: number
    action: string
    payload?: unknown
}

export interface MemexIframeTelemetryMessage {
    type: 'memex:iframe:telemetry'
    bridgeVersion: number
    name: string
    payload?: unknown
}

export type MemexSidebarIframeMessage =
    | MemexIframeReadyMessage
    | MemexIframeRequestAuthMessage
    | MemexIframeOpenExternalUrlMessage
    | MemexIframeNativeActionMessage
    | MemexIframeTelemetryMessage

export function isMemexSidebarIframeMessage(
    value: unknown,
): value is MemexSidebarIframeMessage {
    if (value == null || typeof value !== 'object') {
        return false
    }

    const candidate = value as Partial<MemexSidebarIframeMessage>
    return (
        typeof candidate.type === 'string' &&
        typeof candidate.bridgeVersion === 'number'
    )
}

export function isMemexSidebarHostMessage(
    value: unknown,
): value is MemexSidebarHostMessage {
    if (value == null || typeof value !== 'object') {
        return false
    }

    const candidate = value as Partial<MemexSidebarHostMessage>
    return (
        typeof candidate.type === 'string' &&
        typeof candidate.bridgeVersion === 'number'
    )
}

export function getObsidianSidebarHostedBaseUrl(config: {
    configuredBaseUrl: string | undefined
    mode: string
}): string {
    const configuredBaseUrl = config.configuredBaseUrl?.trim()

    if (configuredBaseUrl != null && configuredBaseUrl.length > 0) {
        return configuredBaseUrl.replace(/\/$/, '')
    }

    if (config.mode === 'development') {
        return DEFAULT_OBSIDIAN_SIDEBAR_DEV_BASE_URL
    }

    return DEFAULT_OBSIDIAN_SIDEBAR_PROD_BASE_URL
}

export function isObsidianAuthFlow(search: string): boolean {
    return isObsidianHostedDashboard(search)
}

export function getObsidianSidebarEmbedUrl(baseUrl: string): string {
    const url = new URL(OBSIDIAN_SIDEBAR_DASHBOARD_PATH, baseUrl)
    url.searchParams.set(
        OBSIDIAN_SIDEBAR_HOST_QUERY_PARAM,
        OBSIDIAN_SIDEBAR_HOST_QUERY_VALUE,
    )

    return url.toString()
}

/**
 * Names the sign-in the plugin started. The auth page sends it back in the
 * `obsidian://` callback, and the plugin takes only a callback that names it.
 */
export const OBSIDIAN_SIGN_IN_QUERY_PARAM = 'obsidianSignIn'

export function getObsidianHostedAuthUrl(params: {
    baseUrl: string
    signInId: string
}): string {
    const url = new URL('/auth', params.baseUrl)
    url.searchParams.set(
        OBSIDIAN_SIDEBAR_HOST_QUERY_PARAM,
        OBSIDIAN_SIDEBAR_HOST_QUERY_VALUE,
    )
    url.searchParams.set(OBSIDIAN_SIGN_IN_QUERY_PARAM, params.signInId)
    return url.toString()
}

export function buildObsidianProtocolCallbackUrl(params: {
    accessToken: string
    refreshToken: string
    signInId: string | null
}): string {
    const hashParams = new URLSearchParams({
        access_token: params.accessToken,
        refresh_token: params.refreshToken,
    })
    // Plugins from before the sign-in id start the login without one.
    const signIn = params.signInId
        ? `${OBSIDIAN_SIGN_IN_QUERY_PARAM}=${encodeURIComponent(params.signInId)}&`
        : ''

    return `${OBSIDIAN_OAUTH_CALLBACK_URL}?${signIn}hash=${encodeURIComponent(hashParams.toString())}`
}
