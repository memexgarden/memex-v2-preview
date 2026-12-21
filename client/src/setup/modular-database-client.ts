import type { MemexAuthClient } from '@/features/auth/services/memex-auth-client'
import { FunctionsClient } from '@supabase/functions-js'
import { PostgrestClient } from '@supabase/postgrest-js'
import type {
    RealtimeClient,
    RealtimeClientOptions,
} from '@supabase/realtime-js'
import type {
    CommonDatabase,
    CommonDataClient,
} from '@app/common/storage/database-client-types'
import {
    MEMEX_API_KEY_HEADER,
    MEMEX_API_KEY_QUERY_PARAM,
} from '@app/common/features/self-hosting/endpoints'

export function getDataClientInfo(): string {
    const env =
        typeof document !== 'undefined'
            ? 'web'
            : typeof navigator !== 'undefined' &&
                navigator.product === 'ReactNative'
              ? 'react-native'
              : 'node'
    return `memex-js-${env}/2.93.2`
}

export function createDatabaseClient(options: {
    url: string
    functionsUrl: string
    key: string
    fetch: typeof fetch
    auth: MemexAuthClient
    realtime: RealtimeClientOptions
}): CommonDataClient {
    const { url, key, auth } = options
    const baseUrl = new URL(url.endsWith('/') ? url : `${url}/`)
    const headers = { 'X-Client-Info': getDataClientInfo() }
    const accessToken = async () =>
        (await auth.getSession())?.access_token ?? key
    const authenticatedFetch: typeof fetch = async (input, init) => {
        const requestHeaders = new Headers(init?.headers)
        if (!requestHeaders.has(MEMEX_API_KEY_HEADER))
            requestHeaders.set(MEMEX_API_KEY_HEADER, key)
        if (!requestHeaders.has('Authorization')) {
            requestHeaders.set('Authorization', `Bearer ${await accessToken()}`)
        }
        return options.fetch(input, { ...init, headers: requestHeaders })
    }
    const rest = new PostgrestClient<
        CommonDatabase,
        { PostgrestVersion: '12' }
    >(new URL('api/v1/rest', baseUrl).href, {
        headers,
        schema: 'public',
        fetch: authenticatedFetch,
    })
    let realtime: RealtimeClient | undefined
    let loading: Promise<RealtimeClient> | undefined
    const loadRealtime = () =>
        (loading ??= import('@supabase/realtime-js')
            .then(({ RealtimeClient }) => {
                const endpoint = new URL('api/v1/realtime', baseUrl)
                endpoint.protocol = endpoint.protocol.replace('http', 'ws')
                realtime = new RealtimeClient(endpoint.href, {
                    ...options.realtime,
                    headers,
                    accessToken,
                    params: { apikey: key, ...options.realtime.params },
                })
                // realtime-js requires params.apikey and sends every param in
                // the socket URL; Memex reads the project key from `key`.
                const socketParams: Record<string, string> = {
                    ...realtime.params,
                    [MEMEX_API_KEY_QUERY_PARAM]: key,
                }
                delete socketParams.apikey
                realtime.params = socketParams
                const client = realtime
                let currentToken: string | undefined
                auth.subscribe(async (session) => {
                    const token = session?.access_token ?? key
                    if (token === currentToken) return
                    await client.setAuth(token)
                    currentToken = token
                })
                return client
            })
            .catch((error) => {
                loading = undefined
                throw error
            }))

    return {
        from: rest.from.bind(rest),
        rpc: rest.rpc.bind(rest),
        schema: rest.schema.bind(rest),
        get functions() {
            return new FunctionsClient(options.functionsUrl, {
                headers,
                customFetch: authenticatedFetch,
            })
        },
        loadRealtime,
        channel: async (...args) => (await loadRealtime()).channel(...args),
        realtime: {
            setAuth: async (token) => (await loadRealtime()).setAuth(token),
        },
        getChannels: () => realtime?.getChannels() ?? [],
        removeChannel: async (channel) =>
            (await loadRealtime()).removeChannel(channel),
        removeAllChannels: async () =>
            (await loading)?.removeAllChannels() ?? [],
    }
}
