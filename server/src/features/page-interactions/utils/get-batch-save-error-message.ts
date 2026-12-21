export function getBatchSaveErrorMessage(error: unknown): string {
    if (error instanceof Error) {
        return error.message
    }

    if (typeof error === 'string') {
        return error
    }

    try {
        const serialized = JSON.stringify(error)
        if (typeof serialized === 'string' && serialized !== '{}') {
            return serialized
        }
    } catch {
        // Fall through to the default error message below.
    }

    return 'Failed to save content entity'
}
