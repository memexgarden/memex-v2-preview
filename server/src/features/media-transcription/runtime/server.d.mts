import type { IncomingMessage, ServerResponse } from 'node:http'

export function ensureFfmpegAvailable(requestId?: string): Promise<void>
export function createTranscriptionRequestHandler(options?: {
    logger?: {
        info: (message: string, fields?: Record<string, unknown>) => void
    }
    reportRequestError?: (failure: {
        error: unknown
        requestId: string
    }) => void | Promise<void>
}): (
    request: IncomingMessage,
    response: ServerResponse,
    url?: URL,
    requestId?: string | string[],
) => Promise<void>
