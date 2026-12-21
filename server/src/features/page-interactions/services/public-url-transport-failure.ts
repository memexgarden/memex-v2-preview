import type { WebFetchFailureReason } from '../types'

type WebFetchTransportFailure = {
    category:
        | 'timeout'
        | 'dns'
        | 'connection_reset'
        | 'connection_refused'
        | 'connection_unreachable'
        | 'tls'
        | 'network'
        | 'unknown'
    code?: string
    description: string
    retryable: boolean
}

function readErrorProperty(error: unknown, property: string): unknown {
    return typeof error === 'object' && error !== null
        ? Reflect.get(error, property)
        : undefined
}

export function getWebFetchTransportFailure(
    error: unknown,
): WebFetchTransportFailure {
    const cause = readErrorProperty(error, 'cause')
    const codeValue =
        readErrorProperty(cause, 'code') ?? readErrorProperty(error, 'code')
    const code = typeof codeValue === 'string' ? codeValue : undefined
    const name = error instanceof Error ? error.name : ''
    const message = error instanceof Error ? error.message : String(error)
    const causeMessage = readErrorProperty(cause, 'message')
    const description = [
        message,
        typeof causeMessage === 'string' && causeMessage !== message
            ? `cause: ${causeMessage}`
            : undefined,
    ]
        .filter(Boolean)
        .join('; ')

    if (
        name === 'AbortError' ||
        name === 'TimeoutError' ||
        code === 'ETIMEDOUT' ||
        code === 'UND_ERR_CONNECT_TIMEOUT' ||
        code === 'UND_ERR_HEADERS_TIMEOUT' ||
        code === 'UND_ERR_BODY_TIMEOUT'
    ) {
        return { category: 'timeout', code, description, retryable: true }
    }
    if (code === 'ENOTFOUND' || code === 'EAI_AGAIN' || code === 'ENODATA') {
        return { category: 'dns', code, description, retryable: true }
    }
    if (code === 'ECONNRESET' || code === 'UND_ERR_SOCKET') {
        return {
            category: 'connection_reset',
            code,
            description,
            retryable: true,
        }
    }
    if (code === 'ECONNREFUSED') {
        return {
            category: 'connection_refused',
            code,
            description,
            retryable: true,
        }
    }
    if (code === 'ENETUNREACH' || code === 'EHOSTUNREACH' || code === 'EPIPE') {
        return {
            category: 'connection_unreachable',
            code,
            description,
            retryable: true,
        }
    }
    if (code?.startsWith('ERR_TLS_') || code?.includes('CERT')) {
        return { category: 'tls', code, description, retryable: true }
    }
    if (error instanceof TypeError && code !== 'ERR_INVALID_URL') {
        return { category: 'network', code, description, retryable: true }
    }

    return { category: 'unknown', code, description, retryable: false }
}

export function getTransportFailureReason(
    failure: WebFetchTransportFailure,
): WebFetchFailureReason {
    if (failure.category === 'dns' && failure.code === 'ENOTFOUND') {
        return 'dns_not_found'
    }
    if (failure.category === 'timeout') return 'timeout'
    if (failure.category.startsWith('connection_')) return 'connection_failed'
    return 'transport_error'
}
