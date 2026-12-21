import type { MemexServicesErrorCode } from '@app/common/features/memex-services/contracts'

const ERRORS = {
    MEMEX_SERVICES_NOT_CONNECTED: {
        httpStatus: 401,
        message: 'This Memex server is not connected to a memex.garden account',
    },
    MEMEX_SERVICES_INSUFFICIENT_CREDITS: {
        httpStatus: 402,
        message: 'The connected memex.garden account has no credits left',
    },
} satisfies Record<
    MemexServicesErrorCode,
    { httpStatus: number; message: string }
>

/** Thrown on memex.garden, and again on the instance that gets the response. */
export class MemexServicesError extends Error {
    readonly httpStatus: number

    constructor(readonly errorCode: MemexServicesErrorCode) {
        super(ERRORS[errorCode].message)
        this.name = 'MemexServicesError'
        this.httpStatus = ERRORS[errorCode].httpStatus
    }
}

export function isMemexServicesErrorCode(
    value: unknown,
): value is MemexServicesErrorCode {
    return typeof value === 'string' && Object.hasOwn(ERRORS, value)
}

export const isMemexCreditsExhaustedError = (error: unknown): boolean =>
    error instanceof MemexServicesError &&
    error.errorCode === 'MEMEX_SERVICES_INSUFFICIENT_CREDITS'
