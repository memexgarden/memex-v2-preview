import { randomBytes } from 'node:crypto'

export function parseEnvFile(source) {
    const result = {}
    for (const rawLine of source.split(/\r?\n/)) {
        const line = rawLine.trim()
        if (!line || line.startsWith('#')) continue
        const match = line.match(/^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/)
        if (!match) continue
        let value = match[2].trim()
        if (value.startsWith('"') && value.endsWith('"')) {
            value = value
                .slice(1, -1)
                .replace(/\\(?:["\\/bfnrt]|u[\da-fA-F]{4})/g, (escape) =>
                    JSON.parse('"' + escape + '"'),
                )
        } else if (value.startsWith("'") && value.endsWith("'")) {
            value = value.slice(1, -1).replace(/\\n/g, '\n')
        }
        result[match[1]] = value
    }
    return result
}

function quoteEnvironmentValue(value) {
    const stringValue = String(value ?? '')
    if (/^[A-Za-z0-9_./:@,+-]*$/.test(stringValue)) return stringValue
    return `"${stringValue.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n')}"`
}

export function updateEnvironment(source, values) {
    const remaining = new Map(Object.entries(values))
    const lines = source.split(/\r?\n/).map((line) => {
        const match = line.match(/^\s*([A-Z][A-Z0-9_]*)=/)
        if (!match || !Object.hasOwn(values, match[1])) return line
        const key = match[1]
        remaining.delete(key)
        return `${key}=${quoteEnvironmentValue(values[key])}`
    })
    if (remaining.size > 0) {
        lines.push('', '# Memex self-hosted configuration')
        for (const [key, value] of remaining) {
            lines.push(`${key}=${quoteEnvironmentValue(value)}`)
        }
    }
    return `${lines.join('\n').replace(/\n+$/, '')}\n`
}

// Where the storage gateway keeps files: the bundled versitygw object-storage
// service (POSIX folder or S3 upstream).
export function buildObjectStorageEnvironment(config, currentEnvironment = {}) {
    const existing = (name) => currentEnvironment[name]?.trim() || ''
    // Same port as config.mjs gives the object-storage service.
    const objectStorageOrigin = `http://127.0.0.1:${
        existing('MEMEX_OBJECT_STORAGE_PORT') ||
        7070 + Number(existing('MEMEX_LAUNCHER_PORT_OFFSET') || 0)
    }`
    const frontendAccessKeyId =
        existing('MEMEX_OBJECT_STORAGE_ACCESS_KEY_ID') ||
        existing('MEMEX_S3_ACCESS_KEY_ID') ||
        `GK${randomBytes(12).toString('hex')}`
    const frontendSecretAccessKey =
        existing('MEMEX_OBJECT_STORAGE_SECRET_ACCESS_KEY') ||
        existing('MEMEX_S3_SECRET_ACCESS_KEY') ||
        randomBytes(32).toString('hex')
    if (config.storageMode === 's3') {
        const region = config.s3Region || 'us-east-1'
        return {
            MEMEX_OBJECT_STORAGE_BACKEND: 's3',
            MEMEX_OBJECT_STORAGE_URL: objectStorageOrigin,
            MEMEX_OBJECT_STORAGE_REGION: region,
            MEMEX_OBJECT_STORAGE_BUCKET: config.s3Bucket,
            MEMEX_OBJECT_STORAGE_ACCESS_KEY_ID: frontendAccessKeyId,
            MEMEX_OBJECT_STORAGE_SECRET_ACCESS_KEY: frontendSecretAccessKey,
            MEMEX_OBJECT_STORAGE_S3_ENDPOINT: config.s3Endpoint,
            MEMEX_OBJECT_STORAGE_S3_REGION: region,
            MEMEX_OBJECT_STORAGE_S3_BUCKET: config.s3Bucket,
            MEMEX_OBJECT_STORAGE_S3_ACCESS_KEY_ID: config.s3AccessKeyId,
            MEMEX_OBJECT_STORAGE_S3_SECRET_ACCESS_KEY:
                config.s3SecretAccessKey || '',
            MEMEX_OBJECT_STORAGE_S3_FORCE_PATH_STYLE: 'true',
            MEMEX_S3_ENDPOINT: objectStorageOrigin,
            MEMEX_S3_REGION: region,
            MEMEX_S3_BUCKET: config.s3Bucket,
            MEMEX_S3_ACCESS_KEY_ID: frontendAccessKeyId,
            MEMEX_S3_SECRET_ACCESS_KEY: frontendSecretAccessKey,
            MEMEX_S3_FORCE_PATH_STYLE: 'true',
        }
    }
    return {
        MEMEX_OBJECT_STORAGE_BACKEND: 'posix',
        MEMEX_OBJECT_STORAGE_URL: objectStorageOrigin,
        MEMEX_OBJECT_STORAGE_REGION: 'us-east-1',
        MEMEX_OBJECT_STORAGE_BUCKET: 'memex',
        MEMEX_OBJECT_STORAGE_ACCESS_KEY_ID: frontendAccessKeyId,
        MEMEX_OBJECT_STORAGE_SECRET_ACCESS_KEY: frontendSecretAccessKey,
        MEMEX_S3_ENDPOINT: objectStorageOrigin,
        MEMEX_S3_REGION: 'us-east-1',
        MEMEX_S3_BUCKET: 'memex',
        MEMEX_S3_ACCESS_KEY_ID: frontendAccessKeyId,
        MEMEX_S3_SECRET_ACCESS_KEY: frontendSecretAccessKey,
        MEMEX_S3_FORCE_PATH_STYLE: 'true',
    }
}
