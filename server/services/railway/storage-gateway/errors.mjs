// Error responses in the shape storage clients already parse: HTTP 400
// with the storage status code in the body, as the storage API answered.

export class GatewayError extends Error {
    constructor(httpStatus, body) {
        super(body.message)
        this.httpStatus = httpStatus
        this.body = body
    }
}

export const errors = {
    noSuchKey: () =>
        new GatewayError(400, {
            statusCode: '404',
            error: 'not_found',
            message: 'Object not found',
            code: 'NoSuchKey',
        }),
    noSuchBucket: () =>
        new GatewayError(400, {
            statusCode: '404',
            error: 'Bucket not found',
            message: 'Bucket not found',
            code: 'NoSuchBucket',
        }),
    accessDenied: (message = 'Access denied') =>
        new GatewayError(400, {
            statusCode: '403',
            error: 'Unauthorized',
            message,
            code: 'AccessDenied',
        }),
    invalidJwt: (message = 'Invalid JWT') =>
        new GatewayError(400, {
            statusCode: '400',
            error: 'InvalidJWT',
            message,
            code: 'InvalidJWT',
        }),
    invalidSignature: (message = 'Invalid signature') =>
        new GatewayError(400, {
            statusCode: '400',
            error: 'InvalidSignature',
            message,
            code: 'InvalidSignature',
        }),
    duplicate: () =>
        new GatewayError(400, {
            statusCode: '409',
            error: 'Duplicate',
            message: 'The resource already exists',
            code: 'KeyAlreadyExists',
        }),
    tooLarge: () =>
        new GatewayError(400, {
            statusCode: '413',
            error: 'Payload too large',
            message: 'The object exceeded the maximum allowed size',
            code: 'EntityTooLarge',
        }),
    invalidKey: (key) =>
        new GatewayError(400, {
            statusCode: '400',
            error: 'InvalidKey',
            message: `Invalid key: ${key}`,
            code: 'InvalidKey',
        }),
    invalidRequest: (message) =>
        new GatewayError(400, {
            statusCode: '400',
            error: 'Error',
            message,
            code: 'InvalidRequest',
        }),
    invalidRange: () =>
        new GatewayError(416, {
            statusCode: '416',
            error: 'InvalidRange',
            message: 'The requested range is not satisfiable',
            code: 'InvalidRange',
        }),
    renderDisabled: () =>
        new GatewayError(400, {
            statusCode: '400',
            error: 'FeatureNotEnabled',
            message: 'Image transformation is not enabled',
            code: 'FeatureNotEnabled',
        }),
    routeNotFound: (method, url) =>
        new GatewayError(404, {
            statusCode: '404',
            error: 'Not Found',
            message: `Route ${method}:${url} not found`,
            code: 'InvalidRequest',
        }),
}
