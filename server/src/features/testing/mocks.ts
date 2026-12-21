/* oxlint-disable typescript/no-explicit-any */
import type { Request, Response } from 'express'

export interface MockRequest extends Partial<Request> {
    method?: string
    headers?: Record<string, string | string[] | undefined>
    body?: unknown
    rawBody?: string
    query?: Record<string, string | string[] | undefined>
    path?: string
    url?: string
}

export interface MockResponse extends Partial<Response> {
    _status?: number
    _body?: unknown
    _headers?: Record<string, string>
}

export function createMockRequest(overrides: MockRequest = {}): Request {
    const rawBody =
        overrides.rawBody ??
        (typeof overrides.body === 'string'
            ? overrides.body
            : overrides.body !== undefined
              ? JSON.stringify(overrides.body)
              : '')
    const headerEntries: Array<[string, string]> = Object.entries(
        overrides.headers ?? {},
    ).flatMap(([key, value]) => {
        if (Array.isArray(value)) {
            return value.map((entry): [string, string] => [key, entry])
        }
        return value != null ? [[key, value]] : []
    })
    const headers = new Headers(headerEntries)

    return {
        method: 'GET',
        body: {},
        query: {},
        path: '/',
        url: '/',
        ...overrides,
        headers: headers as unknown as Record<
            string,
            string | string[] | undefined
        >,
        text: async () => rawBody,
        json: async () =>
            rawBody.trim().length > 0 ? JSON.parse(rawBody) : overrides.body,
    } as Request
}

export function createMockResponse(): Response {
    const response: MockResponse = {
        _status: 200,
        _body: undefined,
        _headers: {},
    }

    const mockRes = {
        status: (code: number) => {
            response._status = code
            return mockRes
        },
        json: (body: unknown) => {
            response._body = body
            return mockRes
        },
        send: (body: unknown) => {
            response._body = body
            return mockRes
        },
        setHeader: (name: string, value: string) => {
            response._headers = response._headers || {}
            response._headers[name] = value
            return mockRes
        },
        removeHeader: (name: string) => {
            if (response._headers) {
                delete response._headers[name]
            }
            return mockRes
        },
        getHeader: (name: string) => {
            return response._headers?.[name]
        },
        writeHead: (status: number, headers?: any) => {
            response._status = status
            if (headers) {
                Object.assign(response._headers!, headers)
            }
            return mockRes
        },
        write: (chunk: any) => {
            if (response._body === undefined) {
                response._body = chunk
            } else if (
                typeof response._body === 'string' ||
                Buffer.isBuffer(response._body)
            ) {
                // Append only when the stored body and the new chunk are strings.
                if (
                    typeof chunk === 'string' &&
                    typeof response._body === 'string'
                ) {
                    response._body += chunk
                }
            }
            return true
        },
        end: (chunk?: any) => {
            if (chunk !== undefined) {
                mockRes.write(chunk)
            }
            return mockRes
        },
        get _status() {
            return response._status
        },
        get _body() {
            return response._body
        },
        get _headers() {
            return response._headers
        },
    }

    return mockRes as unknown as Response
}
