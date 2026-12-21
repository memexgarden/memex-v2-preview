export interface RpcErrorResponse {
    error?:
        | string
        | {
              message: string
              errorCode?: string
          }
}

type ErrorWithOptionalCode = Error & {
    errorCode?: unknown
}

export function serializeRpcError(error: unknown): RpcErrorResponse {
    const errorObject =
        error != null && typeof error === 'object' ? error : undefined
    const message =
        errorObject != null &&
        'message' in errorObject &&
        typeof errorObject.message === 'string'
            ? errorObject.message
            : String(error)
    let errorCode: string | undefined
    if (errorObject != null && 'errorCode' in errorObject) {
        const candidateErrorCode = errorObject.errorCode
        if (typeof candidateErrorCode === 'string') {
            errorCode = candidateErrorCode
        }
    }
    const serializedError: Exclude<
        RpcErrorResponse['error'],
        string | undefined
    > = {
        message,
    }

    if (errorCode != null) {
        serializedError.errorCode = errorCode
    }

    return {
        error: serializedError,
    }
}

export function deserializeRpcError(error: RpcErrorResponse['error']): Error {
    if (typeof error === 'string') {
        return new Error(error)
    }
    if (error == null) {
        return new Error('Unknown RPC error')
    }

    const normalizedError = new Error(error.message)
    if (typeof error.errorCode === 'string') {
        ;(normalizedError as ErrorWithOptionalCode).errorCode = error.errorCode
    }
    return normalizedError
}
