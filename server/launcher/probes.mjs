import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { get as httpGet } from 'node:http'
import { get as httpsGet } from 'node:https'

export async function httpReady(url, { acceptStatuses, ...options } = {}) {
    try {
        const response = await fetch(url, {
            ...options,
            signal: AbortSignal.timeout(3_000),
        })
        await response.arrayBuffer()
        if (Array.isArray(acceptStatuses)) {
            return acceptStatuses.includes(response.status)
        }
        return response.ok
    } catch {
        return false
    }
}

export async function realtimeReadyOnPort({
    port,
    tenantName = 'realtime-dev',
}) {
    return new Promise((resolve) => {
        const request = httpGet(
            `http://127.0.0.1:${port}/api/ping`,
            {
                headers: { Host: tenantName },
            },
            (response) => {
                response.resume()
                resolve(response.statusCode === 200)
            },
        )
        request.setTimeout(3_000, () => request.destroy())
        request.on('error', () => resolve(false))
    })
}

export async function restReadyOnPort({ adminPort }) {
    return httpReady(`http://127.0.0.1:${adminPort}/ready`)
}

export async function objectStorageReadyOnPort({ port }) {
    return httpReady(`http://127.0.0.1:${port}/healthz`)
}

export async function qdrantReadyOnPort({
    port,
    useTls = false,
    certPath = '',
    apiKey = '',
}) {
    if (!useTls) {
        return httpReady(`http://127.0.0.1:${port}/readyz`, {
            headers: { 'api-key': apiKey },
        })
    }
    if (!certPath || !existsSync(certPath)) return false
    const ca = await readFile(certPath)
    return new Promise((resolve) => {
        const request = httpsGet(
            `https://127.0.0.1:${port}/readyz`,
            {
                ca,
                headers: { 'api-key': apiKey },
            },
            (response) => {
                response.resume()
                resolve(response.statusCode === 200)
            },
        )
        request.setTimeout(3_000, () => request.destroy())
        request.on('error', () => resolve(false))
    })
}
