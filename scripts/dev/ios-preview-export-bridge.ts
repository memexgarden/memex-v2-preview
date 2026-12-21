import { chromium } from 'playwright'
import {
    createServer,
    type IncomingMessage,
    type ServerResponse,
} from 'node:http'
import { homedir } from 'node:os'
import path from 'node:path'
import { writeFile } from 'node:fs/promises'
import { resolveMemexWebAppOrigin } from './local-web-origin.mjs'

type DevicePreset = 'iphone' | 'ipad' | 'ratio1024x500'

type ExportedFile = {
    device: DevicePreset
    path: string
    width: number
    height: number
}

type ExportResponse = {
    success: boolean
    files: ExportedFile[]
    error?: string
}

type ExportRequest = {
    previewUrl?: string
}

const HOST = '127.0.0.1'
const PORT = 4721
const DEFAULT_CDP_URL = 'http://127.0.0.1:9222'
const MEMEX_WEB_APP_ORIGIN = resolveMemexWebAppOrigin()
const DEFAULT_IOS_PREVIEW_EXPORT_URL = `${MEMEX_WEB_APP_ORIGIN}/iospreview?scale=1&export=1`
const EXPORT_VIEWPORT = { width: 3200, height: 3300 }
const DEVICE_ORDER: DevicePreset[] = ['iphone', 'ipad', 'ratio1024x500']
const PREVIEW_DIMENSIONS: Record<
    DevicePreset,
    { width: number; height: number }
> = {
    iphone: { width: 1284, height: 2778 },
    ipad: { width: 2064, height: 2752 },
    ratio1024x500: { width: 3072, height: 1500 },
}

let activeExport: Promise<ExportResponse> | null = null

function isAllowedOrigin(origin: string): boolean {
    try {
        const parsed = new URL(origin)
        if (parsed.protocol !== 'http:') {
            return false
        }
        return (
            parsed.hostname === 'localhost' ||
            parsed.hostname === '127.0.0.1' ||
            parsed.hostname === '::1'
        )
    } catch {
        return false
    }
}

function buildResponseHeaders(origin?: string): Record<string, string> {
    const resolvedOrigin =
        origin && isAllowedOrigin(origin) ? origin : MEMEX_WEB_APP_ORIGIN

    return {
        'Access-Control-Allow-Origin': resolvedOrigin,
        'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type',
        'Content-Type': 'application/json',
    }
}

function sendJson(
    res: ServerResponse,
    statusCode: number,
    payload: unknown,
    origin?: string,
): void {
    res.writeHead(statusCode, buildResponseHeaders(origin))
    res.end(JSON.stringify(payload))
}

async function readRequestBody(req: IncomingMessage): Promise<string> {
    return new Promise((resolve, reject) => {
        let body = ''
        req.setEncoding('utf8')
        req.on('data', (chunk) => {
            body += chunk
        })
        req.on('end', () => resolve(body))
        req.on('error', reject)
    })
}

function getDownloadsDirectory(): string {
    return path.join(homedir(), 'Downloads')
}

function buildTimestamp(): string {
    return new Date().toISOString().replaceAll(':', '-').replaceAll('.', '-')
}

function readPngDimensions(buffer: Buffer): { width: number; height: number } {
    if (buffer.length < 24) {
        throw new Error('PNG file is too small to parse dimensions.')
    }
    const signatureHex = buffer.subarray(0, 8).toString('hex')
    if (signatureHex !== '89504e470d0a1a0a') {
        throw new Error('Exported image is not a PNG.')
    }
    return {
        width: buffer.readUInt32BE(16),
        height: buffer.readUInt32BE(20),
    }
}

async function ensureChromeCdpReady(cdpBaseUrl: string): Promise<void> {
    const normalizedUrl = cdpBaseUrl.endsWith('/')
        ? cdpBaseUrl.slice(0, -1)
        : cdpBaseUrl
    const versionUrl = `${normalizedUrl}/json/version`

    try {
        const response = await fetch(versionUrl, {
            signal: AbortSignal.timeout(4000),
        })
        if (!response.ok) {
            throw new Error(`CDP endpoint responded with ${response.status}.`)
        }
    } catch (error) {
        throw new Error(
            'Could not reach Chrome debug endpoint at ' +
                `${versionUrl}. Start Chrome with --remote-debugging-port=9222.`,
            { cause: error },
        )
    }
}

async function waitForDashboardReady(
    page: import('playwright').Page,
): Promise<void> {
    const iframeLocator = page.locator('[data-export-dashboard-iframe]')
    await iframeLocator.waitFor({ state: 'visible', timeout: 30000 })

    await iframeLocator.evaluate(async (node) => {
        const iframe = node as HTMLIFrameElement
        const currentPath = iframe.contentWindow?.location.pathname ?? ''
        if (currentPath === '/auth') {
            throw new Error(
                'Dashboard iframe is on /auth. Please log in first.',
            )
        }

        if (iframe.contentDocument?.readyState === 'complete') {
            return
        }

        await new Promise<void>((resolve, reject) => {
            const timer = window.setTimeout(() => {
                reject(new Error('Dashboard iframe load timed out.'))
            }, 30000)

            iframe.addEventListener(
                'load',
                () => {
                    window.clearTimeout(timer)
                    resolve()
                },
                { once: true },
            )
        })
    })

    await page.waitForTimeout(900)

    const iframePathAfterLoad = await iframeLocator.evaluate((node) => {
        const iframe = node as HTMLIFrameElement
        return iframe.contentWindow?.location.pathname ?? ''
    })
    if (iframePathAfterLoad === '/auth') {
        throw new Error(
            'Dashboard iframe redirected to /auth. Please log in first.',
        )
    }
}

async function setPreviewDevice(
    page: import('playwright').Page,
    preset: DevicePreset,
): Promise<void> {
    await page.evaluate((requestedPreset) => {
        const setter = window.__setIosPreviewDevicePreset
        if (typeof setter !== 'function') {
            throw new Error(
                'Preview device setter is unavailable on /iospreview.',
            )
        }
        setter(requestedPreset)
    }, preset)

    await page.waitForFunction(
        (expectedPreset) =>
            document
                .querySelector('[data-export-frame]')
                ?.getAttribute('data-export-device') === expectedPreset,
        preset,
        { timeout: 20000 },
    )
}

function resolvePreviewUrl(requestBody?: ExportRequest): string {
    const candidate = requestBody?.previewUrl ?? DEFAULT_IOS_PREVIEW_EXPORT_URL
    let parsedUrl: URL
    try {
        parsedUrl = new URL(candidate)
    } catch {
        throw new Error('previewUrl must be a valid absolute URL.')
    }

    const isLocalhost =
        parsedUrl.hostname === 'localhost' ||
        parsedUrl.hostname === '127.0.0.1' ||
        parsedUrl.hostname === '::1'
    if (!isLocalhost) {
        throw new Error('previewUrl must point to localhost.')
    }

    if (parsedUrl.pathname !== '/iospreview') {
        throw new Error('previewUrl must target /iospreview.')
    }

    parsedUrl.searchParams.set('scale', '1')
    parsedUrl.searchParams.set('export', '1')
    return parsedUrl.toString()
}

async function runExportJobWithUrl(
    previewUrl: string,
): Promise<ExportResponse> {
    const timestamp = buildTimestamp()
    const cdpUrl = process.env.IOS_EXPORT_CDP_URL ?? DEFAULT_CDP_URL
    const downloadsDirectory = getDownloadsDirectory()

    await ensureChromeCdpReady(cdpUrl)
    const browser = await chromium.connectOverCDP(cdpUrl)

    const context = browser.contexts()[0]
    if (!context) {
        await browser.close()
        throw new Error(
            'No browser context found in connected Chrome session.' +
                ' Ensure at least one Chrome profile window is open.',
        )
    }

    const page = await context.newPage()

    try {
        await page.setViewportSize(EXPORT_VIEWPORT)
        await page.goto(previewUrl, {
            waitUntil: 'networkidle',
            timeout: 60000,
        })

        await page.waitForSelector('[data-export-ready="1"]', {
            timeout: 30000,
        })
        await page.waitForFunction(
            () => typeof window.__setIosPreviewDevicePreset === 'function',
            { timeout: 30000 },
        )
        await page.evaluate(async () => {
            if (document.fonts?.ready) {
                await document.fonts.ready
            }
        })

        const files: ExportedFile[] = []
        for (const preset of DEVICE_ORDER) {
            await setPreviewDevice(page, preset)
            await waitForDashboardReady(page)

            const frame = page.locator('[data-export-frame]')
            const screenshot = await frame.screenshot({
                type: 'png',
                scale: 'css',
                timeout: 60000,
            })

            const actual = readPngDimensions(screenshot)
            const expected = PREVIEW_DIMENSIONS[preset]
            if (
                actual.width !== expected.width ||
                actual.height !== expected.height
            ) {
                throw new Error(
                    `Screenshot dimension mismatch for ${preset}:` +
                        ` expected ${expected.width}x${expected.height},` +
                        ` got ${actual.width}x${actual.height}.`,
                )
            }

            const filePath = path.join(
                downloadsDirectory,
                `memex-premium-${preset}-${expected.width}x${expected.height}-${timestamp}.png`,
            )
            await writeFile(filePath, screenshot)
            files.push({
                device: preset,
                path: filePath,
                width: expected.width,
                height: expected.height,
            })
        }

        return {
            success: true,
            files,
        }
    } finally {
        await page.close({ runBeforeUnload: false }).catch(() => undefined)
        await browser.close().catch(() => undefined)
    }
}

const server = createServer(async (req, res) => {
    const origin = req.headers.origin
    const reqUrl = new URL(req.url ?? '/', `http://${HOST}:${PORT}`)

    if (req.method === 'OPTIONS') {
        res.writeHead(204, buildResponseHeaders(origin))
        res.end()
        return
    }

    if (
        reqUrl.pathname === '/ios-preview/export/health' &&
        req.method === 'GET'
    ) {
        sendJson(
            res,
            200,
            {
                ok: true,
                busy: activeExport != null,
            },
            origin,
        )
        return
    }

    if (reqUrl.pathname === '/ios-preview/export' && req.method === 'POST') {
        if (activeExport) {
            sendJson(
                res,
                409,
                {
                    success: false,
                    files: [],
                    error: 'An export job is already running.',
                } satisfies ExportResponse,
                origin,
            )
            return
        }

        let requestBody: ExportRequest | undefined
        try {
            const rawBody = await readRequestBody(req)
            if (rawBody.trim().length > 0) {
                requestBody = JSON.parse(rawBody) as ExportRequest
            }
        } catch {
            sendJson(
                res,
                400,
                {
                    success: false,
                    files: [],
                    error: 'Request body must be valid JSON.',
                } satisfies ExportResponse,
                origin,
            )
            return
        }

        let previewUrl: string
        try {
            previewUrl = resolvePreviewUrl(requestBody)
        } catch (error) {
            sendJson(
                res,
                400,
                {
                    success: false,
                    files: [],
                    error:
                        error instanceof Error
                            ? error.message
                            : 'Invalid preview URL.',
                } satisfies ExportResponse,
                origin,
            )
            return
        }

        activeExport = runExportJobWithUrl(previewUrl)
        try {
            const exportResult = await activeExport
            sendJson(res, 200, exportResult, origin)
        } catch (error) {
            const message =
                error instanceof Error
                    ? error.message
                    : 'Unknown export error from bridge.'
            sendJson(
                res,
                500,
                {
                    success: false,
                    files: [],
                    error: message,
                } satisfies ExportResponse,
                origin,
            )
        } finally {
            activeExport = null
        }
        return
    }

    sendJson(
        res,
        404,
        {
            success: false,
            files: [],
            error: `Route not found: ${req.method} ${reqUrl.pathname}`,
        } satisfies ExportResponse,
        origin,
    )
})

server.listen(PORT, HOST, () => {
    console.warn(
        `[ios-export-bridge] running on http://${HOST}:${PORT}` +
            ` (downloads -> ${getDownloadsDirectory()})`,
    )
})

server.on('error', (error: NodeJS.ErrnoException) => {
    if (error.code === 'EADDRINUSE') {
        console.warn(
            `[ios-export-bridge] Reusing existing server on http://${HOST}:${PORT}`,
        )
        process.exit(0)
        return
    }

    console.error('[ios-export-bridge] failed to start:', error)
    process.exit(1)
})
