/**
 * Backend entry: the stored-page viewer proxy (`/api/proxy`) of the
 * self-hosted server (coverage-plan/backend-only.md, edge router:
 * viewer-proxy-isolation; same rules as the hosted edge router).
 *
 * Proxied pages share the app's URL origin, so every response must carry the
 * sandbox CSP (opaque origin, no allow-same-origin), drop upstream cookies,
 * never forward the app's cookies or credentials upstream, and refuse
 * private network targets. Expectations about page content come from the
 * live page.
 */
import { describe, expect, it } from 'vitest'
import { resolveTestStack } from '../core/tests/index'

const PUBLIC_ARTICLE_URL = 'https://en.wikipedia.org/wiki/Sourdough'
const SANDBOX_CSP = 'sandbox allow-scripts allow-popups'

async function proxy(
    targetUrl: string,
    init: RequestInit & { headers?: Record<string, string> } = {},
) {
    const stack = await resolveTestStack()
    const url = new URL('/api/proxy', stack.baseUrl)
    url.searchParams.set('url', targetUrl)
    return fetch(url, {
        redirect: 'manual',
        signal: AbortSignal.timeout(60_000),
        ...init,
    })
}

async function liveTitle(url: string): Promise<string> {
    const html = await (await fetch(url)).text()
    const match = /<title>([^<]*)<\/title>/i.exec(html)
    if (!match) throw new Error(`${url} served no <title>.`)
    return match[1]!.trim()
}

describe('viewer proxy isolation', () => {
    it('serves a public page sandboxed, without upstream cookies', async () => {
        const expectedTitle = await liveTitle(PUBLIC_ARTICLE_URL)
        const response = await proxy(PUBLIC_ARTICLE_URL)
        const body = await response.text()

        expect({ status: response.status, body: body.slice(0, 200) }).toEqual(
            expect.objectContaining({ status: 200 }),
        )
        const csp = response.headers.get('content-security-policy') ?? ''
        expect(csp).toContain(SANDBOX_CSP)
        expect(csp).not.toContain('allow-same-origin')
        expect(response.headers.get('set-cookie')).toBeNull()
        expect(body).toContain(expectedTitle)
    })

    it('refuses private, loopback, link-local and own-origin targets', async () => {
        const stack = await resolveTestStack()
        const targets = [
            'http://127.0.0.1:55622/',
            'http://localhost/',
            `${stack.baseUrl}/api/v1/auth/health`,
            'http://169.254.169.254/latest/meta-data/',
            'http://[::1]/',
            'http://10.0.0.1/',
            'http://192.168.1.1/',
            'http://[::ffff:127.0.0.1]/',
            'file:///etc/passwd',
            'https://user:secret@en.wikipedia.org/wiki/Sourdough',
        ]
        const results: Record<string, number> = {}
        for (const target of targets) {
            const response = await proxy(target)
            await response.body?.cancel()
            results[target] = response.status
        }
        expect(results).toEqual(
            Object.fromEntries(targets.map((target) => [target, 400])),
        )
    })

    it('refuses worker scripts and non-GET methods', async () => {
        const worker = await proxy(PUBLIC_ARTICLE_URL, {
            headers: { 'sec-fetch-dest': 'serviceworker' },
        })
        await worker.body?.cancel()
        expect(worker.status).toBe(403)

        const post = await proxy(PUBLIC_ARTICLE_URL, { method: 'POST' })
        await post.body?.cancel()
        expect(post.status).toBe(405)
    })
})
