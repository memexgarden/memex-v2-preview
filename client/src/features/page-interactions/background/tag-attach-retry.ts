import { isUserLibraryTagAttachProvisioningDelayError } from '@app/common/features/page-interactions/storage'

export class TagAttachTargetNotReadyError extends Error {
    constructor(message: string) {
        super(message)
        this.name = 'TagAttachTargetNotReadyError'
    }
}

/** Whether a tag attach may be tried again: its target is not saved yet, or the library is still being set up. */
export function isRetryableTagAttachError(
    error: unknown,
    options: { retryIfTargetNotReady: boolean },
): boolean {
    return (
        (options.retryIfTargetNotReady &&
            error instanceof TagAttachTargetNotReadyError) ||
        isUserLibraryTagAttachProvisioningDelayError(error)
    )
}
