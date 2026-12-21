import { GatewayError } from './errors.mjs'

// Memex buckets. `images` is publicly readable; everything else is read and
// written only by the service role or through a signed URL.
export const BUCKETS = new Map([
    ['images', { public: true }],
    ['pdf-assets', { public: false }],
    ['media', { public: false }],
    ['ai-runtime-state', { public: false }],
    ['content-bodies', { public: false }],
    ['content-fetches', { public: false }],
])

// The characters object names may contain, as in the storage API before.
export const VALID_KEY = /^(\w|\/|!|-|\.|\*|'|\(|\)| |&|\$|@|=|;|:|\+|,|\?)*$/

export function imageProcessingError(httpStatus, statusCode, message) {
    return new GatewayError(httpStatus, {
        statusCode: String(statusCode),
        error: 'ImageProcessingError',
        message: message || 'Image transformation failed',
        code: 'ImageProcessingError',
    })
}
