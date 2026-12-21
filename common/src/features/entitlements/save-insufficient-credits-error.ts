export const SAVE_INSUFFICIENT_CREDITS_ERROR =
    'You are out of credits. Add credits to keep saving.'
export const SAVE_INSUFFICIENT_CREDITS_ERROR_CODE =
    'SAVE_CONTENT_INSUFFICIENT_CREDITS'

export class SaveInsufficientCreditsError extends Error {
    readonly errorCode = SAVE_INSUFFICIENT_CREDITS_ERROR_CODE

    constructor(message = SAVE_INSUFFICIENT_CREDITS_ERROR) {
        super(message)
        this.name = 'SaveInsufficientCreditsError'
    }
}

/**
 * A save that needs credits the user does not have: on a self-hosted server
 * also one whose memex.garden account is missing or used up.
 */
export const isSaveCreditsErrorCode = (code: unknown): boolean =>
    code === SAVE_INSUFFICIENT_CREDITS_ERROR_CODE ||
    code === 'MEMEX_SERVICES_NOT_CONNECTED' ||
    code === 'MEMEX_SERVICES_INSUFFICIENT_CREDITS'
