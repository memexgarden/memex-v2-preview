import { errors } from './errors.mjs'

const RENDER_SOURCE_URL_TTL_SECONDS = 600
// Objects keep the type the uploader declared and are served on the app
// origin, so only inert media types render inline. The hosted edge router
// applies the same policy to public requests.
const INLINE_ASSET_MIME_TYPE =
    /^(?:image\/(?:avif|bmp|gif|jpeg|png|webp|x-icon|vnd\.microsoft\.icon)|(?:audio|video)\/[a-z0-9.+-]+)$/
const ASSET_CONTENT_SECURITY_POLICY =
    "default-src 'none'; style-src 'unsafe-inline'; sandbox"
function readS3Config(env) {
    const value = (name) => env[name]?.trim() || ''
    const forcePathStyle = value('MEMEX_S3_FORCE_PATH_STYLE').toLowerCase()
    if (!['', 'true', 'false'].includes(forcePathStyle)) {
        throw new Error('MEMEX_S3_FORCE_PATH_STYLE must be true or false')
    }
    const config = {
        endpoint: value('MEMEX_S3_ENDPOINT'),
        region: value('MEMEX_S3_REGION'),
        bucket: value('MEMEX_S3_BUCKET'),
        accessKeyId: value('MEMEX_S3_ACCESS_KEY_ID'),
        secretAccessKey: value('MEMEX_S3_SECRET_ACCESS_KEY'),
        forcePathStyle: forcePathStyle === 'true',
    }
    for (const [name, field] of [
        ['MEMEX_S3_REGION', 'region'],
        ['MEMEX_S3_BUCKET', 'bucket'],
        ['MEMEX_S3_ACCESS_KEY_ID', 'accessKeyId'],
        ['MEMEX_S3_SECRET_ACCESS_KEY', 'secretAccessKey'],
    ]) {
        if (!config[field]) throw new Error(`${name} is missing`)
    }
    if (config.endpoint) void new URL(config.endpoint)
    return config
}

function s3Status(error) {
    return error?.$metadata?.httpStatusCode
}

function isS3NotFound(error) {
    return (
        s3Status(error) === 404 ||
        error?.name === 'NotFound' ||
        error?.name === 'NoSuchKey'
    )
}

// Memex objects in one S3 bucket, each Memex bucket a key prefix in it.
export function createObjectStore(env) {
    const s3Config = readS3Config(env)
    // The S3 SDK loads with the first object request, not with the gateway:
    // the bucket list and status routes never reach S3.
    let clientPromise = null
    const loadS3 = () =>
        (clientPromise ??= import('@aws-sdk/client-s3').then((sdk) => ({
            sdk,
            s3: new sdk.S3Client({
                ...(s3Config.endpoint ? { endpoint: s3Config.endpoint } : {}),
                region: s3Config.region,
                forcePathStyle: s3Config.forcePathStyle,
                credentials: {
                    accessKeyId: s3Config.accessKeyId,
                    secretAccessKey: s3Config.secretAccessKey,
                },
                // Many S3-compatible stores reject the SDK's default trailing checksums.
                requestChecksumCalculation: 'WHEN_REQUIRED',
                responseChecksumValidation: 'WHEN_REQUIRED',
            }),
        })))
    const s3Bucket = s3Config.bucket
    const objectKey = (bucket, name) => `${bucket}/${name}`
    // Keep an interrupted mutation bounded well below the reservation's
    // reconciliation window, including the copy and delete phases of a move.
    const mutationOptions = () => ({ abortSignal: AbortSignal.timeout(90_000) })

    async function* listObjectSizes(prefix) {
        const { sdk, s3 } = await loadS3()
        for await (const page of sdk.paginateListObjectsV2(
            { client: s3 },
            { Bucket: s3Bucket, Prefix: prefix },
        )) {
            for (const object of page.Contents ?? []) {
                if (
                    !object.Key?.startsWith(prefix) ||
                    !Number.isSafeInteger(object.Size)
                ) {
                    throw new Error('Invalid storage inventory')
                }
                yield { key: object.Key, size: object.Size }
            }
        }
    }

    async function headObject(bucket, name) {
        const { sdk, s3 } = await loadS3()
        try {
            return await s3.send(
                new sdk.HeadObjectCommand({
                    Bucket: s3Bucket,
                    Key: objectKey(bucket, name),
                }),
                { abortSignal: AbortSignal.timeout(30_000) },
            )
        } catch (error) {
            if (isS3NotFound(error)) return null
            throw error
        }
    }

    async function signRenderSourceUrl(bucket, name) {
        const [{ sdk, s3 }, { getSignedUrl }] = await Promise.all([
            loadS3(),
            import('@aws-sdk/s3-request-presigner'),
        ])
        return getSignedUrl(
            s3,
            new sdk.GetObjectCommand({
                Bucket: s3Bucket,
                Key: objectKey(bucket, name),
            }),
            { expiresIn: RENDER_SOURCE_URL_TTL_SECONDS },
        )
    }

    async function putObject(bucket, name, upsert, upload) {
        const { sdk, s3 } = await loadS3()
        try {
            await s3.send(
                new sdk.PutObjectCommand({
                    Bucket: s3Bucket,
                    Key: objectKey(bucket, name),
                    Body: upload.body,
                    ContentLength: upload.contentLength,
                    ContentType: upload.contentType,
                    CacheControl: upload.cacheControl,
                    ...(upsert ? {} : { IfNoneMatch: '*' }),
                }),
                mutationOptions(),
            )
        } catch (error) {
            if (!upsert && s3Status(error) === 412) throw errors.duplicate()
            throw error
        }
    }

    async function readObject({
        bucket,
        name,
        isHead,
        ifNoneMatch,
        ifModifiedSince,
        range,
        download,
    }) {
        const input = {
            Bucket: s3Bucket,
            Key: objectKey(bucket, name),
            ...(ifNoneMatch ? { IfNoneMatch: ifNoneMatch } : {}),
            ...(ifModifiedSince
                ? { IfModifiedSince: new Date(ifModifiedSince) }
                : {}),
        }
        const { sdk, s3 } = await loadS3()
        let object
        try {
            object = await s3.send(
                isHead
                    ? new sdk.HeadObjectCommand(input)
                    : new sdk.GetObjectCommand({
                          ...input,
                          ...(range ? { Range: range } : {}),
                      }),
            )
        } catch (error) {
            if (s3Status(error) === 304) {
                return { status: 304 }
            }
            if (isS3NotFound(error)) throw errors.noSuchKey()
            if (s3Status(error) === 416) throw errors.invalidRange()
            throw error
        }
        const headers = {
            'content-type': object.ContentType ?? 'application/octet-stream',
            'cache-control': object.CacheControl ?? 'no-cache',
            'accept-ranges': 'bytes',
            ...(object.ContentLength !== undefined
                ? { 'content-length': String(object.ContentLength) }
                : {}),
            ...(object.ETag ? { etag: object.ETag } : {}),
            ...(object.LastModified
                ? { 'last-modified': object.LastModified.toUTCString() }
                : {}),
            ...(object.ContentRange
                ? { 'content-range': object.ContentRange }
                : {}),
        }
        if (download !== null) {
            const filename = download || name.split('/').at(-1)
            headers['content-disposition'] =
                `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`
        }
        const mimeType = headers['content-type']
            .split(';')[0]
            .trim()
            .toLowerCase()
        headers['content-security-policy'] = ASSET_CONTENT_SECURITY_POLICY
        headers['x-content-type-options'] = 'nosniff'
        // The declared type stays: internal readers take it from the response.
        if (!INLINE_ASSET_MIME_TYPE.test(mimeType)) {
            headers['content-disposition'] ??= 'attachment'
        }
        return {
            status: object.ContentRange ? 206 : 200,
            headers,
            openBody: !isHead && object.Body ? () => object.Body : undefined,
            destroyBodyOnClose: true,
        }
    }

    async function deleteObject(bucket, name) {
        const { sdk, s3 } = await loadS3()
        await s3.send(
            new sdk.DeleteObjectCommand({
                Bucket: s3Bucket,
                Key: objectKey(bucket, name),
            }),
            mutationOptions(),
        )
    }

    async function moveObject(source, destination) {
        const { sdk, s3 } = await loadS3()
        await s3.send(
            new sdk.CopyObjectCommand({
                Bucket: s3Bucket,
                Key: objectKey(destination.bucket, destination.name),
                CopySource: `${s3Bucket}/${objectKey(source.bucket, source.name)
                    .split('/')
                    .map(encodeURIComponent)
                    .join('/')}`,
            }),
            mutationOptions(),
        )
        await deleteObject(source.bucket, source.name)
    }

    return {
        headObject,
        listObjectSizes,
        putObject,
        readObject,
        signRenderSourceUrl,
        deleteObject,
        moveObject,
    }
}
