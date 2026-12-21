import { isResponseObject } from '@app/common/utils/response-object'
import { parseSessionTokens } from './instance-response-parser'
import {
    MEMEX_API_KEY_HEADER,
    resolveMemexPublicEndpoints,
} from '@app/common/features/self-hosting/endpoints'
import type { MemexAuthClient } from './memex-auth-client'
import type { AuthenticatedInstanceSession } from './types'
import { toAuthSessionPayload, toAuthUser } from './memex-auth-payload'

export interface InstanceAuthDeps {
    legacyClientInfo?: string
    getApiUrl: () => string
    getPublishableKey: () => string
    fetch?: typeof fetch
}

const nonemptyString = (value: unknown): value is string =>
    typeof value === 'string' && value.length > 0

export function readSecondFactorChallenge(value: unknown) {
    if (
        isResponseObject(value) &&
        value.code === 'mfa_required' &&
        nonemptyString(value.challenge)
    )
        return {
            code: 'mfa_required' as const,
            challenge: value.challenge,
        }
}

function readErrorPayload(value: unknown) {
    if (!isResponseObject(value)) return
    const { code, error_code, message, error_description, msg } = value
    if (
        (error_code === undefined || typeof error_code === 'string') &&
        (message === undefined || typeof message === 'string') &&
        (error_description === undefined ||
            typeof error_description === 'string') &&
        (msg === undefined || typeof msg === 'string')
    )
        return { code, error_code, message, error_description, msg }
}

export class InstanceAuthRequestError extends Error {
    constructor(
        message: string,
        readonly status: number,
        readonly code?: string,
    ) {
        super(message)
    }
}

export function createInstanceAuthRequest(deps: InstanceAuthDeps) {
    // Authentication and its session storage belong to the instance that
    // was selected when the runtime started. A later profile switch must not
    // send that instance's password, factor or access token to the new one.
    const endpoint = resolveMemexPublicEndpoints(deps.getApiUrl()).authApiUrl
    const key = deps.getPublishableKey()
    const ensureSelected = () => {
        if (
            endpoint !==
            resolveMemexPublicEndpoints(deps.getApiUrl()).authApiUrl
        ) {
            throw new Error(
                'The active Memex instance changed. Start sign-in again.',
            )
        }
    }
    const request = async (
        path: string,
        options: {
            body?: object
            accessToken?: string
            method?: 'GET' | 'POST' | 'PUT' | 'DELETE'
            legacyClientHeaders?: boolean
            allowSecondFactor?: boolean
            /** Send and store the instance's cookies (only the extension sign-in link uses one). */
            includeCookies?: boolean
        } = {},
    ) => {
        ensureSelected()
        const headers = new Headers({
            [MEMEX_API_KEY_HEADER]: key,
            authorization: `Bearer ${options.accessToken ?? key}`,
            'x-memex-api-version': '2024-01-01',
        })
        const method = options.method ?? (options.body ? 'POST' : 'GET')
        if (method !== 'GET') {
            headers.set(
                'content-type',
                options.legacyClientHeaders
                    ? 'application/json;charset=UTF-8'
                    : 'application/json',
            )
        }
        if (options.legacyClientHeaders && deps.legacyClientInfo) {
            headers.set('x-client-info', deps.legacyClientInfo)
        }
        const response = await (deps.fetch ?? fetch)(`${endpoint}/${path}`, {
            method,
            body: options.body ? JSON.stringify(options.body) : undefined,
            headers,
            ...(!options.legacyClientHeaders && {
                credentials: options.includeCookies ? 'include' : 'omit',
                cache: 'no-store',
                redirect: 'error',
            }),
        })
        const data: unknown =
            response.status === 204 ? undefined : await response.json()
        ensureSelected()
        if (response.ok) return data
        if (
            response.status === 401 &&
            options.allowSecondFactor &&
            readSecondFactorChallenge(data)
        ) {
            return data
        }
        const error = readErrorPayload(data)
        const message =
            error && (error.message || error.error_description || error.msg)
        throw new InstanceAuthRequestError(
            message || `Authentication request failed (${response.status})`,
            response.status,
            error
                ? (error.error_code ??
                      (typeof error.code === 'string' ? error.code : undefined))
                : undefined,
        )
    }
    const url = (path: string) => {
        ensureSelected()
        return `${endpoint}/${path}`
    }
    return Object.assign(request, { url, ensureSelected })
}

export async function installInstanceSession(
    auth: MemexAuthClient,
    payload: unknown,
): Promise<AuthenticatedInstanceSession> {
    const tokens = await parseSessionTokens(payload)
    const installed = await auth.restoreSession(tokens)
    const user = toAuthUser(installed.user)!
    const session = toAuthSessionPayload(installed)
    return {
        user: { ...user, accessToken: session.accessToken },
        session: { ...session, providerId: user.providerId ?? null },
    }
}
