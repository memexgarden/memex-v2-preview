export class AdminUpdateRequestError extends Error {
    constructor(
        message: string,
        readonly statusCode: number,
    ) {
        super(message)
    }
}
