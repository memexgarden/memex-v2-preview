/**
 * Backend entry: the public image and PDF proxies never fetch private network
 * targets (coverage-plan/backend-only.md, outbound request hardening:
 * proxy-refuses-private-targets).
 *
 * A listener on this machine's loopback stands in for an internal service.
 * The stack runs on the same machine, so any request a proxy sends to a
 * loopback target reaches it, and the test can prove that none did.
 */
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { describe, expect, it, onTestFinished } from 'vitest'
import { createTestBackend } from '../core/tests/api'

// Real public files used as controls. The image is a Wikimedia thumbnail of
// the Wikipedia "Sourdough" article's preview image (Wikimedia serves only
// its standard widths); the PDF is the W3C's WAI test document.
const PUBLIC_IMAGE_URL =
    'https://upload.wikimedia.org/wikipedia/commons/thumb/c/c6/Sourdough_Bread_Loaf.jpg/500px-Sourdough_Bread_Loaf.jpg'
const PUBLIC_PDF_URL =
    'https://www.w3.org/WAI/ER/tests/xhtml/testfiles/resources/pdf/dummy.pdf'

async function startInternalService(): Promise<{
    port: number
    hits: string[]
    server: Server
}> {
    const hits: string[] = []
    const server = createServer((request, response) => {
        hits.push(`${request.method} ${request.url}`)
        response.writeHead(200, { 'content-type': 'application/pdf' })
        response.end('%PDF-1.4 internal')
    })
    // `::` with dual-stack accepts 127.0.0.1 and ::1.
    await new Promise<void>((resolve) => server.listen(0, '::', resolve))
    return { port: (server.address() as AddressInfo).port, hits, server }
}

function privateTargets(port: number): string[] {
    return [
        `http://127.0.0.1:${port}/latest/meta-data/`,
        `http://localhost:${port}/admin`,
        `http://[::1]:${port}/admin`,
        `http://0.0.0.0:${port}/admin`,
        'http://169.254.169.254/latest/meta-data/',
        'http://10.0.0.1/',
        'http://192.168.1.1/',
        // Public DNS names that resolve to loopback.
        `http://localtest.me:${port}/admin`,
        `http://127.0.0.1.nip.io:${port}/admin`,
        // A public redirector pointing at the internal service.
        `https://httpbin.org/redirect-to?url=${encodeURIComponent(`http://127.0.0.1:${port}/redirected`)}`,
        `file:///etc/passwd`,
    ]
}

describe('outbound proxies', () => {
    it('fetch-image-proxy refuses private targets and fetches a public image', async () => {
        const backend = await createTestBackend()
        onTestFinished(() => backend.close())
        const internal = await startInternalService()
        onTestFinished(
            () =>
                new Promise<void>((resolve) =>
                    internal.server.close(() => resolve()),
                ),
        )

        for (const url of privateTargets(internal.port)) {
            const result = await backend.callFunction<{ bytesBase64?: string }>(
                'fetch-image-proxy',
                { body: { url } },
            )
            expect({ url, refused: result.status >= 400 }).toEqual({
                url,
                refused: true,
            })
            expect(result.body).not.toHaveProperty('bytesBase64')
        }
        expect(internal.hits).toEqual([])

        const control = await backend.callFunction<{
            bytesBase64: string
            mimeType: string
        }>('fetch-image-proxy', { body: { url: PUBLIC_IMAGE_URL } })
        expect(control.status).toBe(200)
        const direct = await fetch(PUBLIC_IMAGE_URL)
        expect(control.body.mimeType).toBe(direct.headers.get('content-type'))
        expect(
            Buffer.from(control.body.bytesBase64, 'base64').equals(
                Buffer.from(await direct.arrayBuffer()),
            ),
        ).toBe(true)
    })

    it('fetch-pdf-proxy refuses private targets and streams a public PDF', async () => {
        const backend = await createTestBackend()
        onTestFinished(() => backend.close())
        const internal = await startInternalService()
        onTestFinished(
            () =>
                new Promise<void>((resolve) =>
                    internal.server.close(() => resolve()),
                ),
        )

        for (const url of privateTargets(internal.port)) {
            const result = await backend.callFunction('fetch-pdf-proxy', {
                method: 'GET',
                query: { url },
            })
            expect({ url, refused: result.status >= 400 }).toEqual({
                url,
                refused: true,
            })
        }
        expect(internal.hits).toEqual([])

        const direct = Buffer.from(
            await (await fetch(PUBLIC_PDF_URL)).arrayBuffer(),
        )
        const response = await fetch(
            `${backend.stack.functionsUrl}/fetch-pdf-proxy?url=${encodeURIComponent(PUBLIC_PDF_URL)}`,
            { headers: { 'x-memex-key': backend.stack.publishableKey } },
        )
        expect(response.status).toBe(200)
        const proxied = Buffer.from(await response.arrayBuffer())
        expect(proxied.equals(direct)).toBe(true)
    })
})
