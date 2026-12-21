import type { App } from '@supabase/lite'
import { createHash } from 'node:crypto'

type StorageAdapter = NonNullable<App['_storageAdapter']>
type Metadata = Awaited<ReturnType<StorageAdapter['headObject']>>

async function readObjectBytes(
    body: Parameters<StorageAdapter['uploadObject']>[3],
): Promise<Buffer> {
    if (body instanceof Uint8Array) return Buffer.from(body)
    const reader = body.getReader()
    const chunks: Buffer[] = []
    try {
        for (;;) {
            const chunk = await reader.read()
            if (chunk.done) return Buffer.concat(chunks)
            chunks.push(Buffer.from(chunk.value))
        }
    } finally {
        reader.releaseLock()
    }
}

export function createTestObjectStorage(): StorageAdapter {
    const buckets = new Map<
        string,
        Map<string, { data: Buffer; metadata: Metadata }>
    >()
    // Lite assigns a metadata version after uploading object bytes. The bytes
    // storage serves the current object, keyed by bucket and path.
    const read = (bucket: string, key: string) => {
        const object = buckets.get(bucket)?.get(key)
        if (!object) throw new Error('Test storage object does not exist')
        return object
    }
    const write = (
        bucket: string,
        key: string,
        object: { data: Buffer; metadata: Metadata },
    ) => {
        const objects = buckets.get(bucket) ?? new Map()
        objects.set(key, object)
        buckets.set(bucket, objects)
    }

    return {
        driver: buckets,
        async getObject(bucket, key) {
            const { data, metadata } = read(bucket, key)
            return { body: data, metadata, httpStatusCode: 200 }
        },
        async uploadObject(
            bucket,
            key,
            _version,
            body,
            contentType,
            cacheControl,
        ) {
            const data = await readObjectBytes(body)
            const metadata = {
                cacheControl,
                contentLength: data.length,
                size: data.length,
                mimetype: contentType,
                lastModified: new Date(),
                eTag: createHash('sha256').update(data).digest('hex'),
                httpStatusCode: 200,
            }
            write(bucket, key, { data, metadata })
            return metadata
        },
        async deleteObject(bucket, key) {
            buckets.get(bucket)?.delete(key)
        },
        async deleteObjects(bucket, keys) {
            const objects = buckets.get(bucket)
            if (!objects) return
            for (const key of keys) objects.delete(key)
        },
        async copyObject(
            sourceBucket,
            source,
            _version,
            destinationBucket,
            destination,
        ) {
            const { data, metadata } = read(sourceBucket, source)
            const copied = { ...metadata, lastModified: new Date() }
            write(destinationBucket, destination, {
                data,
                metadata: copied,
            })
            return copied
        },
        async headObject(bucket, key) {
            return read(bucket, key).metadata
        },
        async privateAssetUrl() {
            throw new Error(
                'Private asset URLs are unavailable in the test storage adapter',
            )
        },
    }
}
