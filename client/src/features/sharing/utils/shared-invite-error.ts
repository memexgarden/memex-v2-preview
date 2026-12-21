export function classifySharedInviteError(error: unknown): {
    message: string
    isExpectedClientError: boolean
} {
    const errorCode =
        error != null && typeof error === 'object'
            ? (error as { errorCode?: unknown }).errorCode
            : undefined

    if (errorCode === 'SHARED_INVITE_NOT_FOUND') {
        return {
            message:
                'Shared invite not found. This link may be invalid, expired, or has been revoked.',
            isExpectedClientError: true,
        }
    }

    if (errorCode === 'SHARED_INVITE_KEY_REQUIRED') {
        return {
            message: 'Shared invite key is required.',
            isExpectedClientError: true,
        }
    }

    return {
        message: 'This shared invite could not be opened.',
        isExpectedClientError: false,
    }
}
