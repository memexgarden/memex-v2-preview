/** The caller can correct this, so the message may cross a function call. */
export class ActionInputError extends Error {
    readonly httpStatus = 400
}
