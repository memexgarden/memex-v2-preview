import { createHash } from 'crypto'
import { writeFile } from 'fs/promises'
import type { IncomingMessage, ServerResponse } from 'http'
import { brotliCompressSync, constants as zlibConstants } from 'zlib'
import {
    SAVE_URL_RUNTIME_MIN_APP_VERSION,
    SAVE_URL_RUNTIME_PROTOCOL_VERSION,
    SIDEBAR_RUNTIME_MIN_APP_VERSION,
    SIDEBAR_RUNTIME_PROTOCOL_VERSION,
} from '../constants'

interface RuntimeManifestParams {
    enabled?: boolean
    scriptUrl: string
    version: string
    sha256: string
}

export interface SidebarRuntimeStageManifest {
    scriptUrl: string
    sha256: string
}

/**
 * The drawer stage is a chunked build. Injecting it means injecting its
 * `entryDeps` chunks and then the drawer script; its other chunks load when
 * the drawer asks for them. Chunk ids are the build's chunk file names.
 */
export interface SidebarRuntimeDrawerStageManifest extends SidebarRuntimeStageManifest {
    entryDeps: string[]
    chunks: Record<string, SidebarRuntimeStageManifest>
}

export interface SidebarRuntimeStagesManifest {
    core: SidebarRuntimeStageManifest
    drawer: SidebarRuntimeDrawerStageManifest
}

export function getSha256Digests(content: string | Buffer) {
    const hash = createHash('sha256').update(content)
    const hex = hash.digest('hex')
    const base64 = Buffer.from(hex, 'hex').toString('base64')

    return { hex, base64 }
}

function acceptsBrotli(req: IncomingMessage) {
    let acceptsWildcard = false
    for (const value of req.headers['accept-encoding']?.split(',') ?? []) {
        const [encoding, ...parameters] = value.toLowerCase().split(';')
        const name = encoding.trim()
        if (name !== 'br' && name !== '*') continue

        const quality = parameters
            .map((parameter) => parameter.trim())
            .find((parameter) => parameter.startsWith('q='))
        const accepts = quality === undefined || Number(quality.slice(2)) > 0
        if (name === 'br') return accepts
        acceptsWildcard = accepts
    }
    return acceptsWildcard
}

function brotliCompressJavaScript(
    content: string | Buffer,
    quality = zlibConstants.BROTLI_MAX_QUALITY,
) {
    return brotliCompressSync(Buffer.from(content), {
        params: {
            [zlibConstants.BROTLI_PARAM_QUALITY]: quality,
        },
    })
}

export async function writeBrotliJavaScriptFile(
    filePath: string,
    content: string,
) {
    await writeFile(`${filePath}.br`, brotliCompressJavaScript(content))
}

export function serveJavaScriptContent(
    req: IncomingMessage,
    res: ServerResponse,
    content: string | Buffer,
    extraHeaders: Record<string, string> = {},
) {
    const shouldServeBrotli = acceptsBrotli(req)
    const responseContent = shouldServeBrotli
        ? brotliCompressJavaScript(content, 5)
        : Buffer.from(content)

    res.setHeader('Content-Type', 'application/javascript')
    res.setHeader('Vary', 'Accept-Encoding')

    if (shouldServeBrotli) {
        res.setHeader('Content-Encoding', 'br')
    }

    for (const [header, value] of Object.entries(extraHeaders)) {
        res.setHeader(header, value)
    }

    res.setHeader('Content-Length', responseContent.length)
    res.end(responseContent)
}

// The mobile app injects `stages.core` with each page. When the core's registry
// requests lazy chunks, the app uses `stages.drawer.chunks` to supply them.
export function buildSidebarRuntimeManifest({
    enabled = true,
    version,
    stages,
}: {
    enabled?: boolean
    version: string
    stages: SidebarRuntimeStagesManifest
}) {
    return {
        enabled,
        protocolVersion: SIDEBAR_RUNTIME_PROTOCOL_VERSION,
        version,
        stages,
        minAppVersion: SIDEBAR_RUNTIME_MIN_APP_VERSION,
        createdAt: new Date().toISOString(),
    }
}

export function buildSaveUrlRuntimeManifest({
    enabled = true,
    scriptUrl,
    version,
    sha256,
}: RuntimeManifestParams) {
    return {
        enabled,
        protocolVersion: SAVE_URL_RUNTIME_PROTOCOL_VERSION,
        version,
        scriptUrl,
        sha256,
        minAppVersion: SAVE_URL_RUNTIME_MIN_APP_VERSION,
        createdAt: new Date().toISOString(),
    }
}
