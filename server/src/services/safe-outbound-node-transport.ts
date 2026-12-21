import type { LookupFunction } from 'node:net'
import { isIP } from 'node:net'
import { request as requestHttp, type IncomingMessage } from 'node:http'
import { request as requestHttps } from 'node:https'
import { Readable } from 'node:stream'
import { createBrotliDecompress, createGunzip, createInflate } from 'node:zlib'
import type { SafeOutboundTransport } from './safe-outbound-request-service'

const NULL_BODY_STATUSES = new Set([204, 205, 304])

function decodeBody(upstream: IncomingMessage, headers: Headers): Readable {
    const encoding = headers.get('content-encoding')?.trim().toLowerCase()
    const decoder =
        encoding === 'gzip'
            ? createGunzip()
            : encoding === 'br'
              ? createBrotliDecompress()
              : encoding === 'deflate'
                ? createInflate()
                : null
    if (!decoder) return upstream

    headers.delete('content-encoding')
    headers.delete('content-length')
    upstream.on('error', (error) => decoder.destroy(error))
    return upstream.pipe(decoder)
}

/**
 * Binds each connection to the validated address, so the name can't resolve
 * somewhere else between the check and the connection. Node only: install it
 * from Node entry points with `setSafeOutboundTransport`.
 */
export const nodePinnedOutboundTransport: SafeOutboundTransport = (
    url,
    init,
    addresses,
) =>
    new Promise((resolve, reject) => {
        const address =
            addresses.find((candidate) => isIP(candidate) === 4) ?? addresses[0]
        const family = isIP(address)
        const lookup: LookupFunction = (_hostname, options, callback) => {
            if (options.all) {
                callback(null, [{ address, family }])
                return
            }
            callback(null, address, family)
        }
        const send = url.protocol === 'https:' ? requestHttps : requestHttp
        const headers: Record<string, string> = {
            'accept-encoding': 'gzip, deflate, br',
        }
        new Headers(init.headers).forEach((value, name) => {
            if (name !== 'accept-encoding') {
                headers[name] = value
            }
        })
        const upstreamRequest = send(
            url,
            {
                method: init.method ?? 'GET',
                headers,
                agent: false,
                lookup,
                signal: init.signal ?? undefined,
            },
            (upstream) => {
                // This runs on a later network event, outside the Promise
                // executor, so anything thrown here would crash the process.
                try {
                    const status = upstream.statusCode ?? 502
                    if (status < 200 || status > 599) {
                        throw new Error(
                            `Remote server returned unsupported status ${status}`,
                        )
                    }
                    const headers = new Headers()
                    for (
                        let index = 0;
                        index < upstream.rawHeaders.length;
                        index += 2
                    ) {
                        headers.append(
                            upstream.rawHeaders[index],
                            upstream.rawHeaders[index + 1],
                        )
                    }

                    if (
                        init.method === 'HEAD' ||
                        NULL_BODY_STATUSES.has(status)
                    ) {
                        upstream.resume()
                        resolve(new Response(null, { status, headers }))
                        return
                    }

                    const body = Readable.toWeb(
                        decodeBody(upstream, headers),
                    ) as ReadableStream<Uint8Array>
                    resolve(
                        new Response(body, {
                            status,
                            statusText: upstream.statusMessage,
                            headers,
                        }),
                    )
                } catch (error) {
                    upstream.destroy()
                    reject(error)
                }
            },
        )
        upstreamRequest.on('error', reject)
        upstreamRequest.end()
    })
