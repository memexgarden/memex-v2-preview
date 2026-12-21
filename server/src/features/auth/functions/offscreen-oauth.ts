import { getEnv } from '~/utils/env'
import type { WrapperDeps, WrapperOptions } from '@shared/wrapper.ts'
import { OffscreenOAuthDocumentLogic } from '../logic/offscreen-oauth'

export async function offscreenOAuth(
    _payload: unknown,
    deps: WrapperDeps,
): Promise<Response> {
    const { request } = deps
    const url = new URL(request.url)
    const provider = url.searchParams.get('provider') ?? undefined
    const scopes = url.searchParams.get('scopes') ?? undefined
    const authOrigin = getEnv('MEMEX_PUBLIC_ORIGIN') || deps.getApiUrl()
    const publishableKey =
        deps.getPublishableKey?.() ?? getEnv('MEMEX_ANON_KEY')

    // The extensions this instance serves, as the auth server reads them.
    const parentOrigins = (
        getEnv('MEMEX_EXTENSION_IDS')?.trim() ||
        'jafcdndekgfbdajgmkiogbjackacckdp'
    )
        .split(',')
        .map((id) => id.trim())
        .filter((id) => /^[a-p]{32}$/.test(id))
        .map((id) => `chrome-extension://${id}`)

    const html = new OffscreenOAuthDocumentLogic().buildDocument({
        authOrigin,
        publishableKey,
        provider: provider ?? '',
        scopes: scopes ?? '',
        parentOrigins,
    })

    return new Response(html, {
        status: 200,
        headers: {
            'Content-Type': 'text/html; charset=utf-8',
            'Cache-Control': 'no-store',
        },
    })
}

export const offscreenOAuthOptions: WrapperOptions = {
    skipBodyParsing: true,
    cors: { allowedOrigins: ['*'] },
}
