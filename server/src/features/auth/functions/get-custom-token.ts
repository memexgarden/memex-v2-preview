import type { WrapperDeps, WrapperOptions } from '@shared/wrapper.ts'

export async function getCustomToken(
    _payload: unknown,
    _deps: WrapperDeps,
): Promise<Response> {
    return new Response(
        JSON.stringify({
            error: 'Not implemented: Custom tokens are not used by Memex Auth',
        }),
        {
            status: 501,
            headers: { 'Content-Type': 'application/json' },
        },
    )
}

export const getCustomTokenOptions: WrapperOptions = {
    requiresAuth: true,
    oauthExposure: false,
    cors: {
        allowedOrigins: ['*'],
        allowCredentials: false,
    },
}
