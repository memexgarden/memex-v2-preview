import { errors } from './errors.mjs'

export class ImageRenderLogic {
    constructor({ store, renderer }) {
        this.store = store
        this.renderer = renderer
    }

    async renderImage({
        bucket,
        name,
        accept,
        ifNoneMatch,
        readTransform,
        createSignal,
    }) {
        if (!this.renderer.isConfigured()) {
            throw errors.renderDisabled()
        }
        const head = await this.store.headObject(bucket, name)
        if (!head) throw errors.noSuchKey()
        // Report disabled rendering or a missing source before invalid transforms.
        const transform = readTransform()
        const sourceUrl = await this.store.signRenderSourceUrl(bucket, name)
        const payload = {
            sourceUrl,
            ...(head.ETag ? { sourceETag: head.ETag } : {}),
            ...(head.LastModified
                ? { sourceLastModified: head.LastModified.toUTCString() }
                : {}),
            ...(accept !== undefined ? { accept } : {}),
            ...(ifNoneMatch !== undefined ? { ifNoneMatch } : {}),
            transform,
        }
        const response = await this.renderer.render(payload, createSignal())
        return { head, response }
    }
}
