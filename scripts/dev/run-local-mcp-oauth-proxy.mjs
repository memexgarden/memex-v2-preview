/* global process, Buffer, URL, Headers, fetch, console */
/* oxlint-disable no-console */

import http from 'node:http'

const port = Number.parseInt(
    process.env.MEMEX_LOCAL_MCP_PROXY_PORT ?? '8788',
    10,
)
const upstreamOrigin = (
    process.env.MEMEX_LOCAL_MCP_UPSTREAM ?? 'http://localhost:54321'
).replace(/\/$/, '')

function replaceAll(value, from, to) {
    return value
        .split(from)
        .join(to)
        .split(encodeURIComponent(from))
        .join(encodeURIComponent(to))
}

function mapPath(pathname) {
    if (pathname === '/__health') {
        return null
    }

    if (pathname === '/.well-known/oauth-authorization-server') {
        return '/api/v1/functions/mcp-server/.well-known/oauth-authorization-server'
    }

    if (
        pathname === '/.well-known/oauth-protected-resource' ||
        pathname === '/.well-known/oauth-protected-resource/mcp' ||
        pathname ===
            '/.well-known/oauth-protected-resource/api/v1/functions/mcp-server'
    ) {
        return `/api/v1/functions/mcp-server${pathname}`
    }

    if (pathname === '/oauth' || pathname.startsWith('/oauth/')) {
        return `/api/v1/functions/mcp-server${pathname}`
    }

    if (
        pathname === '/mcp' ||
        pathname === '/mcp/' ||
        pathname.startsWith('/mcp/')
    ) {
        return `/api/v1/functions/mcp-server${pathname.slice('/mcp'.length)}`
    }

    return undefined
}

async function readRequestBody(request) {
    const chunks = []
    for await (const chunk of request) {
        chunks.push(chunk)
    }
    return Buffer.concat(chunks)
}

function writeJson(response, status, body) {
    response.writeHead(status, {
        'content-type': 'application/json; charset=utf-8',
    })
    response.end(JSON.stringify(body, null, 2))
}

const server = http.createServer(async (request, response) => {
    try {
        const incomingUrl = new URL(
            request.url ?? '/',
            `http://${request.headers.host}`,
        )
        const upstreamPath = mapPath(incomingUrl.pathname)

        if (upstreamPath === null) {
            writeJson(response, 200, {
                ok: true,
                mode: 'local-mcp-oauth-proxy',
                upstreamOrigin,
            })
            return
        }

        if (upstreamPath === undefined) {
            writeJson(response, 404, {
                error: 'Unknown local MCP proxy route',
                path: incomingUrl.pathname,
            })
            return
        }

        const publicOrigin = incomingUrl.origin
        const upstreamUrl = new URL(`${upstreamOrigin}${upstreamPath}`)
        incomingUrl.searchParams.forEach((value, key) => {
            upstreamUrl.searchParams.append(key, value)
        })
        const headers = new Headers()
        for (const [key, value] of Object.entries(request.headers)) {
            if (Array.isArray(value)) {
                headers.set(key, value.join(', '))
            } else if (value != null) {
                headers.set(key, value)
            }
        }
        headers.set('host', upstreamUrl.host)
        headers.set('x-forwarded-host', incomingUrl.host)
        headers.set('x-forwarded-path', incomingUrl.pathname)
        headers.set('x-forwarded-proto', incomingUrl.protocol.replace(':', ''))
        headers.set('x-memex-forwarded-host', incomingUrl.host)
        headers.set('x-memex-forwarded-path', incomingUrl.pathname)
        headers.set(
            'x-memex-forwarded-proto',
            incomingUrl.protocol.replace(':', ''),
        )
        headers.delete('content-length')

        const method = request.method ?? 'GET'
        const rawBody =
            method === 'GET' || method === 'HEAD'
                ? undefined
                : await readRequestBody(request)
        const body = rawBody ? Buffer.from(rawBody.toString('utf8')) : undefined
        const upstreamResponse = await fetch(upstreamUrl, {
            method,
            headers,
            body,
            redirect: 'manual',
        })

        const responseHeaders = new Headers(upstreamResponse.headers)
        const authenticateHeader = responseHeaders.get('www-authenticate')
        if (authenticateHeader) {
            responseHeaders.set(
                'www-authenticate',
                replaceAll(authenticateHeader, upstreamOrigin, publicOrigin),
            )
        }
        const locationHeader = responseHeaders.get('location')
        if (locationHeader) {
            responseHeaders.set(
                'location',
                replaceAll(locationHeader, upstreamOrigin, publicOrigin),
            )
        }
        responseHeaders.delete('content-encoding')
        responseHeaders.delete('content-length')
        responseHeaders.delete('transfer-encoding')
        const responseBody = Buffer.from(await upstreamResponse.arrayBuffer())
        const rewrittenResponseBody = Buffer.from(
            replaceAll(
                responseBody.toString('utf8'),
                upstreamOrigin,
                publicOrigin,
            ),
        )
        response.writeHead(
            upstreamResponse.status,
            Object.fromEntries(responseHeaders.entries()),
        )
        response.end(rewrittenResponseBody)
    } catch (error) {
        writeJson(response, 502, {
            error: 'Local MCP proxy request failed',
            message: error instanceof Error ? error.message : String(error),
        })
    }
})

server.listen(port, () => {
    console.log(
        `Memex local MCP OAuth proxy listening on http://localhost:${port}/mcp -> ${upstreamOrigin}/api/v1/functions/mcp-server`,
    )
})
