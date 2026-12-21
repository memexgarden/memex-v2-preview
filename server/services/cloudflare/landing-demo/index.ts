import { LANDING_DEMO_EDGE_ORIGIN as demo } from '../../../../common/src/features/demo-mode/types'
import { MEMEX_API_KEY_HEADER } from '../../../../common/src/features/self-hosting/endpoints'
import { usesDashboardAskShell } from '../../../../common/src/features/self-hosting/app-shell'
import { cachedInitialSearch } from './cache'

interface Env {
    ASSETS: { fetch(request: Request): Promise<Response> }
    VERSION: { id: string }
    LANDING_DEMO_BACKEND_ORIGIN: string
}

interface Context {
    waitUntil(task: Promise<unknown>): void
}

const searchPaths = new Set([
    '/api/v1/functions/create-landing-demo-session',
    '/api/v1/functions/stream-search',
])

function forwardRequest(request: Request, url: URL, backend: string) {
    const target = new URL(backend)
    target.pathname = url.pathname
    target.search = url.search
    const upstream = new Request(target, request)
    if (searchPaths.has(url.pathname)) {
        const headers = new Headers()
        for (const name of [
            'authorization',
            'content-type',
            'content-encoding',
            MEMEX_API_KEY_HEADER,
        ]) {
            const value = request.headers.get(name)
            if (value) headers.set(name, value)
        }
        return fetch(upstream, { headers, redirect: 'manual' })
    }
    upstream.headers.delete('cookie')
    upstream.headers.delete('host')
    return fetch(upstream, { redirect: 'manual' })
}

async function wakeBackend(backend: string) {
    const response = await fetch(backend + '/healthz', { cache: 'no-store' })
    await response.body?.cancel()
    if (!response.ok)
        throw new Error(`Demo health check failed (${response.status})`)
}

export default {
    async fetch(request: Request, env: Env, ctx: Context): Promise<Response> {
        const backend = env.LANDING_DEMO_BACKEND_ORIGIN
        if (!backend) {
            throw new Error('LANDING_DEMO_BACKEND_ORIGIN is not set')
        }
        const url = new URL(request.url)
        const path = url.pathname
        const forward = () => forwardRequest(request, url, backend)
        if (request.method === 'POST' && searchPaths.has(path)) {
            return cachedInitialSearch(request, env.VERSION.id, forward, ctx)
        }
        if (
            path.startsWith('/api/') ||
            path.startsWith('/media/') ||
            path === '/auth'
        ) {
            return forward()
        }
        if (request.method !== 'GET' && request.method !== 'HEAD') {
            return new Response(null, { status: 405 })
        }
        if (path === '/runtime-config.js') {
            // Railway rotates the publishable key on restart. Keep the instance
            // config live but route its public endpoints through this origin.
            const response = await forward()
            if (!response.ok || request.method === 'HEAD') return response
            return new Response(
                (await response.text()).replaceAll(backend, demo),
                {
                    headers: {
                        'Content-Type': 'text/javascript; charset=utf-8',
                        'Cache-Control': 'no-store',
                    },
                },
            )
        }
        if (path === '/app-shell/manifest.json') {
            return Response.json(
                { enabled: false },
                { headers: { 'Cache-Control': 'no-store' } },
            )
        }

        const page =
            path === '/dashboard' ||
            path.startsWith('/dashboard/') ||
            path.startsWith('/read/')
        if (page) {
            if (request.method === 'GET') ctx.waitUntil(wakeBackend(backend))
            url.pathname = usesDashboardAskShell(path)
                ? '/dashboard-ask.html'
                : '/index.html'
            url.search = ''
        } else if (path.startsWith('/files/')) {
            url.pathname = '/public' + path
        } else if (path.startsWith('/images/')) {
            url.pathname = '/public/files' + path
        }
        const asset = await env.ASSETS.fetch(new Request(url, request))
        const response = new Response(asset.body, asset)
        if (page || path.endsWith('.html')) {
            response.headers.delete('X-Frame-Options')
            response.headers.set(
                'Content-Security-Policy',
                "frame-ancestors 'self' https://memex.garden https://www.memex.garden http://localhost:3002",
            )
            response.headers.set('Cache-Control', 'no-store')
            response.headers.set('X-Robots-Tag', 'noindex, nofollow')
        } else if (path.startsWith('/assets/') && asset.ok) {
            response.headers.set(
                'Cache-Control',
                'public, max-age=31536000, immutable',
            )
        }
        if (url.pathname.startsWith('/public/files/')) {
            response.headers.set('Access-Control-Allow-Origin', '*')
        }
        return response
    },
}
