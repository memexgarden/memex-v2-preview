import { errors } from './errors.mjs'
import { signJwt } from './tokens.mjs'
import { classifyUserFile } from './user-file.mjs'

const SIGNED_UPLOAD_URL_TTL_SECONDS = 2 * 60 * 60

export class StorageGatewayLogic {
    constructor(deps) {
        this.deps = deps
    }

    async signDownload({ bucket, name, expiresIn }) {
        if (!(await this.deps.storage.headObject(bucket, name)))
            throw errors.noSuchKey()
        return signJwt(
            { url: `${bucket}/${name}`, scope: 'download' },
            this.deps.authJwtSecret,
            expiresIn,
        )
    }

    async signUpload({ bucket, name, upsert }) {
        if (!upsert && (await this.deps.storage.headObject(bucket, name))) {
            throw errors.duplicate()
        }
        return signJwt(
            { url: `${bucket}/${name}`, upsert, scope: 'upload' },
            this.deps.authJwtSecret,
            SIGNED_UPLOAD_URL_TTL_SECONDS,
        )
    }

    readObject(params) {
        return this.deps.storage.readObject(params)
    }

    renderImage(params) {
        return this.deps.imageRender.renderImage(params)
    }

    async putObject({ bucket, name, upsert, upload, owner, sourceName }) {
        const destination = { bucket, name }
        if (sourceName) {
            const source = classifyUserFile(bucket, sourceName)
            const target = classifyUserFile(bucket, name)
            if (
                source?.kind !== 'pdf' ||
                !source.userId ||
                source.userId !== owner?.toLowerCase() ||
                target?.kind !== 'pdf' ||
                target.userId
            ) {
                throw errors.accessDenied()
            }
        }
        return this.deps.quota.mutate(
            {
                operation: sourceName ? 'move' : 'put',
                source: sourceName ? { bucket, name: sourceName } : destination,
                destination: sourceName ? destination : undefined,
                owner,
                size: upload.contentLength,
            },
            async () => {
                await this.deps.storage.putObject(bucket, name, upsert, upload)
                if (sourceName)
                    await this.deps.storage.deleteObject(bucket, sourceName)
            },
        )
    }

    async moveObject({ source, destination }) {
        const head = await this.deps.storage.headObject(
            source.bucket,
            source.name,
        )
        if (!head) throw errors.noSuchKey()
        await this.deps.quota.mutate(
            {
                operation: 'move',
                source,
                destination,
                size: head.ContentLength,
            },
            async () => {
                const current = await this.deps.storage.headObject(
                    source.bucket,
                    source.name,
                )
                if (!current) throw errors.noSuchKey()
                if (
                    current.ContentLength !== head.ContentLength ||
                    current.ETag !== head.ETag
                ) {
                    throw errors.invalidRequest(
                        'The source object changed during the move',
                    )
                }
                if (
                    await this.deps.storage.headObject(
                        destination.bucket,
                        destination.name,
                    )
                ) {
                    throw errors.duplicate()
                }
                await this.deps.storage.moveObject(source, destination)
            },
        )
    }

    async deleteObjects({ bucket, names }) {
        const deleted = []
        for (const name of names) {
            const head = await this.deps.storage.headObject(bucket, name)
            if (!head) continue
            await this.removeObject(bucket, name)
            deleted.push({
                bucket_id: bucket,
                name,
                metadata: {
                    size: head.ContentLength,
                    mimetype: head.ContentType,
                    eTag: head.ETag,
                },
            })
        }
        return deleted
    }

    async deleteObject({ bucket, name }) {
        if (!(await this.deps.storage.headObject(bucket, name))) {
            throw errors.noSuchKey()
        }
        await this.removeObject(bucket, name)
    }

    removeObject(bucket, name) {
        return this.deps.quota.mutate(
            { operation: 'delete', source: { bucket, name } },
            () => this.deps.storage.deleteObject(bucket, name),
        )
    }
}
