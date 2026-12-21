import path from 'node:path'

export function resolveObjectStorageConfig(
    env,
    { dataDir, ports, credentials },
) {
    const explicitBackendRaw = env.MEMEX_OBJECT_STORAGE_BACKEND?.trim() || ''
    const explicitBackend = explicitBackendRaw.toLowerCase()
    if (explicitBackend && !['auto', 'posix', 's3'].includes(explicitBackend)) {
        throw new Error(
            `Unsupported MEMEX_OBJECT_STORAGE_BACKEND "${explicitBackend}". Expected auto, posix, or s3.`,
        )
    }

    const explicitS3Endpoint =
        env.MEMEX_OBJECT_STORAGE_S3_ENDPOINT?.trim() || ''
    const explicitS3Region = env.MEMEX_OBJECT_STORAGE_S3_REGION?.trim() || ''
    const explicitS3Bucket = env.MEMEX_OBJECT_STORAGE_S3_BUCKET?.trim() || ''
    const explicitS3AccessKeyId =
        env.MEMEX_OBJECT_STORAGE_S3_ACCESS_KEY_ID?.trim() || ''
    const explicitS3SecretAccessKey =
        env.MEMEX_OBJECT_STORAGE_S3_SECRET_ACCESS_KEY?.trim() || ''
    const explicitS3ForcePathStyleRaw =
        env.MEMEX_OBJECT_STORAGE_S3_FORCE_PATH_STYLE?.trim() || ''

    const hasExplicitS3Config = Boolean(
        explicitS3Endpoint ||
        explicitS3AccessKeyId ||
        explicitS3SecretAccessKey ||
        explicitS3Bucket,
    )

    // Railway Storage Buckets expose ENDPOINT, BUCKET, ACCESS_KEY_ID,
    // SECRET_ACCESS_KEY, REGION (service references) or AWS_ENDPOINT_URL,
    // AWS_S3_BUCKET_NAME, AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY,
    // AWS_DEFAULT_REGION, AWS_S3_URL_STYLE (railway bucket credentials).
    const railwayBucketEndpoint =
        env.ENDPOINT?.trim() || env.AWS_ENDPOINT_URL?.trim() || ''
    const railwayBucketRegion =
        env.REGION?.trim() || env.AWS_DEFAULT_REGION?.trim() || ''
    const railwayBucketName =
        env.BUCKET?.trim() || env.AWS_S3_BUCKET_NAME?.trim() || ''
    const railwayBucketAccessKeyId =
        env.ACCESS_KEY_ID?.trim() || env.AWS_ACCESS_KEY_ID?.trim() || ''
    const railwayBucketSecretAccessKey =
        env.SECRET_ACCESS_KEY?.trim() || env.AWS_SECRET_ACCESS_KEY?.trim() || ''
    const railwayBucketUrlStyle = (
        env.AWS_S3_URL_STYLE?.trim() || 'virtual'
    ).toLowerCase()

    const hasRailwayBucketConfig = Boolean(
        railwayBucketEndpoint &&
        railwayBucketName &&
        railwayBucketAccessKeyId &&
        railwayBucketSecretAccessKey,
    )

    let objectStorageBackend
    let objectStorageSource
    if (explicitBackend === 'posix') {
        objectStorageBackend = 'posix'
        objectStorageSource = 'posix'
    } else if (hasExplicitS3Config) {
        objectStorageBackend = 's3'
        objectStorageSource = 'explicit-s3'
    } else if (hasRailwayBucketConfig) {
        objectStorageBackend = 's3'
        objectStorageSource = 'railway-bucket'
    } else if (explicitBackend === 's3') {
        objectStorageBackend = 's3'
        objectStorageSource = 'explicit-s3'
    } else {
        objectStorageBackend = 'posix'
        objectStorageSource = 'posix'
    }

    const useRailwayBucketFallback =
        objectStorageSource === 'railway-bucket' ||
        (objectStorageBackend === 's3' && hasRailwayBucketConfig)

    const objectStorageS3Endpoint =
        explicitS3Endpoint ||
        (useRailwayBucketFallback ? railwayBucketEndpoint : '')
    const objectStorageS3Region =
        explicitS3Region ||
        (useRailwayBucketFallback ? railwayBucketRegion || 'auto' : 'us-east-1')
    const objectStorageS3Bucket =
        explicitS3Bucket || (useRailwayBucketFallback ? railwayBucketName : '')
    const objectStorageS3AccessKeyId =
        explicitS3AccessKeyId ||
        (useRailwayBucketFallback ? railwayBucketAccessKeyId : '')
    const objectStorageS3SecretAccessKey =
        explicitS3SecretAccessKey ||
        (useRailwayBucketFallback ? railwayBucketSecretAccessKey : '')
    const objectStorageS3ForcePathStyle = explicitS3ForcePathStyleRaw
        ? explicitS3ForcePathStyleRaw.toLowerCase() === 'true'
        : objectStorageSource === 'railway-bucket'
          ? railwayBucketUrlStyle === 'path'
          : false

    // Match storage-gateway's requestChecksumCalculation='WHEN_REQUIRED': aws-sdk-go-v2
    // rejects unseekable streaming PutObject bodies over non-TLS HTTP (and some
    // S3-compatible stores reject trailing CRC32 checksums) unless disabled.
    const objectStorageS3DisableDataIntegrityCheck =
        (env.MEMEX_OBJECT_STORAGE_S3_DISABLE_DATA_INTEGRITY_CHECK?.trim() ||
            'true') === 'true'

    const objectStorageOrigin =
        env.MEMEX_OBJECT_STORAGE_URL?.trim() ||
        `http://127.0.0.1:${ports.objectStorage}`
    const objectStorageRegion =
        env.MEMEX_OBJECT_STORAGE_REGION?.trim() ||
        (objectStorageBackend === 's3' ? objectStorageS3Region : 'us-east-1')
    const objectStorageBucket =
        env.MEMEX_OBJECT_STORAGE_BUCKET?.trim() ||
        (objectStorageBackend === 's3' && objectStorageS3Bucket
            ? objectStorageS3Bucket
            : 'memex')
    const objectStorageAccessKeyId =
        env.MEMEX_OBJECT_STORAGE_ACCESS_KEY_ID?.trim() ||
        credentials.objectStorageAccessKeyId
    const objectStorageSecretAccessKey =
        env.MEMEX_OBJECT_STORAGE_SECRET_ACCESS_KEY?.trim() ||
        credentials.objectStorageSecretAccessKey
    const objectStoragePosixDir = path.resolve(
        env.MEMEX_OBJECT_STORAGE_POSIX_DIR?.trim() ||
            path.join(dataDir, 'object-storage'),
    )
    const objectStorageSidecarDir = env.MEMEX_OBJECT_STORAGE_SIDECAR_DIR?.trim()
        ? path.resolve(env.MEMEX_OBJECT_STORAGE_SIDECAR_DIR.trim())
        : ''

    return {
        endpoint: objectStorageOrigin,
        backend: objectStorageBackend,
        source: objectStorageSource,
        region: objectStorageRegion,
        bucket: objectStorageBucket,
        accessKeyId: objectStorageAccessKeyId,
        secretAccessKey: objectStorageSecretAccessKey,
        posix: {
            dir: objectStoragePosixDir,
            sidecarDir: objectStorageSidecarDir,
        },
        s3: {
            endpoint: objectStorageS3Endpoint,
            region: objectStorageS3Region,
            bucket: objectStorageBucket,
            accessKeyId: objectStorageS3AccessKeyId,
            secretAccessKey: objectStorageS3SecretAccessKey,
            forcePathStyle: objectStorageS3ForcePathStyle,
            disableDataIntegrityCheck: objectStorageS3DisableDataIntegrityCheck,
        },
    }
}
