import { randomUUID } from 'node:crypto'
import { errors, GatewayError } from './errors.mjs'
import { classifyUserFile, userFilePrefixes } from './user-file.mjs'

const objectKey = ({ bucket, name }) => `${bucket}/${name}`

export class StorageQuotaLogic {
    constructor({ storage, service }) {
        this.storage = storage
        this.service = service
    }

    async observedSize(key) {
        const separator = key.indexOf('/')
        const head = await this.storage.headObject(
            key.slice(0, separator),
            key.slice(separator + 1),
        )
        if (head && !Number.isSafeInteger(head.ContentLength)) {
            throw new Error('Missing object size in storage inventory')
        }
        return { key, size: head?.ContentLength ?? 0 }
    }

    async *inventory(userId, pdfIds) {
        for (const prefix of userFilePrefixes(userId)) {
            yield* this.storage.listObjectSizes(prefix)
        }
        // Shared PDF names do not contain the uploader. The database supplies
        // just this owner's canonical IDs, including the legacy image bucket.
        for (let offset = 0; offset < pdfIds.length; offset += 8) {
            const keys = pdfIds
                .slice(offset, offset + 8)
                .flatMap((id) => [
                    `pdf-assets/${id}/${id}.pdf`,
                    `images/${id}/${id}.pdf`,
                ])
            for (const item of await Promise.all(
                keys.map((key) => this.observedSize(key)),
            )) {
                if (item.size > 0) yield item
            }
        }
    }

    async initialize(request, { userId, pdfIds }) {
        const submit = async (inventory, initialized) => {
            const result = await this.service.request({
                ...request,
                action: 'inventory',
                userId,
                inventory,
                initialized,
            })
            if (result.status !== 'initialized') {
                throw new Error('Storage inventory failed')
            }
        }
        let batch = []
        for await (const item of this.inventory(userId, pdfIds)) {
            batch.push(item)
            if (batch.length === 256) {
                await submit(batch, false)
                batch = []
            }
        }
        await submit(batch, true)
    }

    async finish(request, success, keys) {
        const result = await this.service.request({
            ...request,
            action: 'finish',
            success,
            observed: success
                ? undefined
                : await Promise.all(keys.map((key) => this.observedSize(key))),
        })
        if (result.status !== 'finished') {
            throw new Error('Storage reservation settlement failed')
        }
    }

    async mutate({ operation, source, destination, owner, size }, write) {
        const file = classifyUserFile(source.bucket, source.name)
        const target =
            destination &&
            classifyUserFile(destination.bucket, destination.name)
        if (!file && !target && !owner) return write()
        if (
            !file ||
            (destination &&
                (!target ||
                    (target.userId && target.userId !== file.userId))) ||
            (owner && file.userId && owner.toLowerCase() !== file.userId)
        ) {
            throw errors.accessDenied()
        }
        const userId = file.userId ?? owner
        if (!userId && operation === 'put') {
            throw errors.invalidRequest('Missing storage owner')
        }
        const request = {
            action: 'reserve',
            operation,
            key: objectKey(source),
            destination: destination && objectKey(destination),
            userId: userId ?? undefined,
            size,
            reservationId: randomUUID(),
        }
        let result = await this.service.request(request)
        if (result.status === 'inventory') {
            await this.initialize(request, result)
            result = await this.service.request(request)
        }
        while (result.status === 'reconcile') {
            await this.finish(
                { ...request, reservationId: result.reservationId },
                false,
                result.keys,
            )
            result = await this.service.request(request)
        }
        if (result.status === 'unowned' && operation === 'delete')
            return write()
        if (result.status === 'exceeded') {
            throw new GatewayError(413, {
                statusCode: '413',
                error: 'Storage quota exceeded',
                message: `Storage limit reached (${result.limit / 1_000_000} MB). Remove files to free space.`,
                code: 'StorageQuotaExceeded',
            })
        }
        if (result.status === 'conflict') {
            throw new GatewayError(409, {
                statusCode: '409',
                error: 'Conflict',
                message: 'Another operation owns this storage object',
                code: 'StorageConflict',
            })
        }
        if (result.status !== 'reserved')
            throw new Error('Storage reservation failed')
        let success = false
        try {
            await write()
            success = true
        } finally {
            await this.finish(
                request,
                success,
                [request.key, request.destination].filter(Boolean),
            )
        }
    }
}
