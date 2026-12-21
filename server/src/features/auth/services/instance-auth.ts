import { MEMEX_PUBLIC_ENDPOINT_PATHS } from '@app/common/features/self-hosting/endpoints'
import { z } from 'zod'
import { getEnv, requireEnv } from '../../../utils/env'
import { resolveApiRouting } from '../../self-hosting/api-routing'

const optionalString = z
    .string()
    .nullish()
    .transform((value) => value ?? undefined)

export const instanceAuthUser = z
    .object({
        id: z.string().uuid(),
        aud: z.string(),
        email: optionalString,
        email_confirmed_at: optionalString,
        last_sign_in_at: optionalString,
        created_at: z.string(),
        is_anonymous: z.boolean().optional(),
        app_metadata: z.record(z.unknown()),
        user_metadata: z.record(z.unknown()),
        identities: z
            .array(
                z
                    .object({
                        id: z.string(),
                        identity_id: z.string(),
                        user_id: z.string(),
                        provider: z.string(),
                        identity_data: z.record(z.unknown()).optional(),
                    })
                    .passthrough(),
            )
            .optional(),
    })
    .passthrough()

export class InstanceAuthError extends Error {
    constructor(
        message: string,
        readonly status?: number,
        readonly code?: string,
    ) {
        super(message)
    }
}

const authErrorPayload = z.object({
    code: z.string().optional(),
    error_code: z.string().optional(),
    message: z.string().optional(),
    msg: z.string().optional(),
    error_description: z.string().optional(),
})

const DEFAULT_AUTH_REQUEST_TIMEOUT_MS = 5_000

export function createInstanceAuthRequest(
    options: {
        origin?: string
        key?: string
        fetch?: typeof fetch
    } = {},
) {
    return async (
        path: string,
        request: {
            accessToken?: string
            method?: 'GET' | 'POST' | 'PUT' | 'DELETE'
            body?: object
            signal?: AbortSignal
        } = {},
    ): Promise<unknown> => {
        const origin = options.origin ?? resolveApiRouting(getEnv).authUrl
        const key =
            request.accessToken ?? options.key ?? requireEnv('MEMEX_AUTH_KEY')
        const endpoint = `${MEMEX_PUBLIC_ENDPOINT_PATHS.authApi}/${path}`
        const headers = new Headers({
            'x-memex-key': requireEnv('MEMEX_ANON_KEY'),
            authorization: `Bearer ${key}`,
        })
        if (request.body !== undefined)
            headers.set('content-type', 'application/json')
        const response = await (options.fetch ?? globalThis.fetch)(
            new URL(endpoint, origin),
            {
                method: request.method ?? 'GET',
                headers,
                body:
                    request.body === undefined
                        ? undefined
                        : JSON.stringify(request.body),
                cache: 'no-store',
                redirect: 'error',
                signal:
                    request.signal ??
                    AbortSignal.timeout(DEFAULT_AUTH_REQUEST_TIMEOUT_MS),
            },
        )
        if (response.status === 204) return null
        const payload: unknown = await response.json()
        if (response.ok) return payload
        const error = authErrorPayload.safeParse(payload)
        throw new InstanceAuthError(
            (error.success &&
                (error.data.message ||
                    error.data.msg ||
                    error.data.error_description)) ||
                `Authentication request failed (${response.status})`,
            response.status,
            error.success
                ? (error.data.error_code ?? error.data.code)
                : undefined,
        )
    }
}

export function asInstanceAuthError(error: unknown): InstanceAuthError {
    return error instanceof InstanceAuthError
        ? error
        : new InstanceAuthError(
              error instanceof Error ? error.message : String(error),
          )
}
