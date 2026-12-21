import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createHash, createHmac } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import process from 'node:process'
import { setTimeout as delay } from 'node:timers/promises'
import {
    createFreshCredentials,
    parseEnvFile,
    privateWrite,
    signProjectJwt,
} from './config.mjs'
import { resolveInstalledBinaries } from './services.mjs'
import { assertPortAvailable } from './supervisor.mjs'

import { PRESERVED_ENV_KEYS } from './migrate-from-compose-env-keys.mjs'

function sha256Hex(data) {
    return createHash('sha256').update(data).digest('hex')
}

function hmacSha256(key, data) {
    return createHmac('sha256', key).update(data).digest()
}

function encodeS3PathSegment(segment) {
    return encodeURIComponent(segment).replace(
        /[!'()*]/g,
        (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`,
    )
}

function encodeS3Key(key) {
    return String(key).split('/').map(encodeS3PathSegment).join('/')
}

function unescapeXml(value) {
    return value
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&apos;/g, "'")
}

// Minimal AWS SigV4 path-style S3 client using Node built-ins only (no extra deps).
async function s3Request({
    endpoint,
    region = 'us-east-1',
    accessKeyId,
    secretAccessKey,
    method,
    pathname,
    query = {},
    headers = {},
    body = Buffer.alloc(0),
}) {
    const base = new URL(endpoint)
    const canonicalPath = pathname.startsWith('/') ? pathname : `/${pathname}`
    const queryEntries = Object.entries(query)
        .filter(([, value]) => value !== undefined && value !== null)
        .map(([k, v]) => [
            encodeS3PathSegment(k),
            encodeS3PathSegment(String(v)),
        ])
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    const canonicalQuery = queryEntries.map(([k, v]) => `${k}=${v}`).join('&')

    const now = new Date()
    const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '')
    const dateStamp = amzDate.slice(0, 8)
    const payloadBuf = Buffer.isBuffer(body) ? body : Buffer.from(body)
    const payloadHash = sha256Hex(payloadBuf)

    const lowerHeaders = {
        host: base.host,
        'x-amz-content-sha256': payloadHash,
        'x-amz-date': amzDate,
    }
    for (const [k, v] of Object.entries(headers)) {
        if (v !== undefined && v !== null && String(v).length > 0) {
            lowerHeaders[k.toLowerCase()] = String(v).trim()
        }
    }

    const sortedHeaderNames = Object.keys(lowerHeaders).sort()
    const canonicalHeaders = sortedHeaderNames
        .map((name) => `${name}:${lowerHeaders[name]}\n`)
        .join('')
    const signedHeaders = sortedHeaderNames.join(';')

    const canonicalRequest = [
        method,
        canonicalPath,
        canonicalQuery,
        canonicalHeaders,
        signedHeaders,
        payloadHash,
    ].join('\n')

    const credentialScope = `${dateStamp}/${region}/s3/aws4_request`
    const stringToSign = [
        'AWS4-HMAC-SHA256',
        amzDate,
        credentialScope,
        sha256Hex(canonicalRequest),
    ].join('\n')

    const kDate = hmacSha256(`AWS4${secretAccessKey}`, dateStamp)
    const kRegion = hmacSha256(kDate, region)
    const kService = hmacSha256(kRegion, 's3')
    const kSigning = hmacSha256(kService, 'aws4_request')
    const signature = createHmac('sha256', kSigning)
        .update(stringToSign)
        .digest('hex')

    const authorization = `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`

    const requestHeaders = { ...lowerHeaders, authorization }
    delete requestHeaders.host

    const url = `${base.origin}${canonicalPath}${canonicalQuery ? `?${canonicalQuery}` : ''}`
    const response = await fetch(url, {
        method,
        headers: requestHeaders,
        body: method === 'GET' || method === 'HEAD' ? undefined : payloadBuf,
        signal: AbortSignal.timeout(120_000),
    })
    return response
}

async function listS3Objects(s3Config) {
    const objects = []
    let continuationToken = null
    while (true) {
        const res = await s3Request({
            ...s3Config,
            method: 'GET',
            pathname: `/${encodeS3PathSegment(s3Config.bucket)}`,
            query: {
                'list-type': '2',
                'max-keys': '1000',
                ...(continuationToken
                    ? { 'continuation-token': continuationToken }
                    : {}),
            },
        })
        const xml = await res.text()
        if (!res.ok) {
            throw new Error(
                `S3 ListObjectsV2 failed on ${s3Config.endpoint}/${s3Config.bucket} (${res.status}): ${xml.slice(0, 500)}`,
            )
        }
        const contentBlocks = xml.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)
        for (const match of contentBlocks) {
            const block = match[1]
            const keyMatch = block.match(/<Key>([\s\S]*?)<\/Key>/)
            const sizeMatch = block.match(/<Size>(\d+)<\/Size>/)
            if (keyMatch) {
                objects.push({
                    key: unescapeXml(keyMatch[1]),
                    size: sizeMatch ? Number(sizeMatch[1]) : 0,
                })
            }
        }
        const truncated = /<IsTruncated>true<\/IsTruncated>/.test(xml)
        const nextMatch = xml.match(
            /<NextContinuationToken>([\s\S]*?)<\/NextContinuationToken>/,
        )
        if (!truncated || !nextMatch) break
        continuationToken = unescapeXml(nextMatch[1])
    }
    return objects
}

async function ensureS3Bucket(s3Config) {
    const head = await s3Request({
        ...s3Config,
        method: 'HEAD',
        pathname: `/${encodeS3PathSegment(s3Config.bucket)}`,
    })
    if (head.ok) return
    if (head.status !== 404) {
        const text = await head.text()
        throw new Error(
            `S3 HeadBucket failed on ${s3Config.endpoint}/${s3Config.bucket} (${head.status}): ${text.slice(0, 400)}`,
        )
    }
    const create = await s3Request({
        ...s3Config,
        method: 'PUT',
        pathname: `/${encodeS3PathSegment(s3Config.bucket)}`,
    })
    if (!create.ok && create.status !== 409) {
        const text = await create.text()
        throw new Error(
            `S3 CreateBucket failed on ${s3Config.endpoint}/${s3Config.bucket} (${create.status}): ${text.slice(0, 400)}`,
        )
    }
}

export async function copyS3Objects({
    source,
    target,
    log = (line) => process.stdout.write(`[launcher:migrate] ${line}\n`),
}) {
    await ensureS3Bucket(target)
    const items = await listS3Objects(source)
    log(
        `Found ${items.length} object(s) in source bucket "${source.bucket}" (${source.endpoint}).`,
    )

    const copied = []
    for (const item of items) {
        const getRes = await s3Request({
            ...source,
            method: 'GET',
            pathname: `/${encodeS3PathSegment(source.bucket)}/${encodeS3Key(item.key)}`,
        })
        if (!getRes.ok) {
            const errText = await getRes.text()
            throw new Error(
                `Failed to GET source object "${item.key}" (${getRes.status}): ${errText.slice(0, 400)}`,
            )
        }
        const body = Buffer.from(await getRes.arrayBuffer())
        const contentType =
            getRes.headers.get('content-type') || 'application/octet-stream'
        const cacheControl = getRes.headers.get('cache-control') || ''
        const contentDisposition =
            getRes.headers.get('content-disposition') || ''
        const contentEncoding = getRes.headers.get('content-encoding') || ''

        const putHeaders = {
            'content-type': contentType,
            ...(cacheControl ? { 'cache-control': cacheControl } : {}),
            ...(contentDisposition
                ? { 'content-disposition': contentDisposition }
                : {}),
            ...(contentEncoding ? { 'content-encoding': contentEncoding } : {}),
        }
        for (const [headerName, headerValue] of getRes.headers.entries()) {
            if (headerName.toLowerCase().startsWith('x-amz-meta-')) {
                putHeaders[headerName.toLowerCase()] = headerValue
            }
        }

        const putRes = await s3Request({
            ...target,
            method: 'PUT',
            pathname: `/${encodeS3PathSegment(target.bucket)}/${encodeS3Key(item.key)}`,
            headers: putHeaders,
            body,
        })
        if (!putRes.ok) {
            const errText = await putRes.text()
            throw new Error(
                `Failed to PUT target object "${item.key}" (${putRes.status}): ${errText.slice(0, 400)}`,
            )
        }
        copied.push({
            key: item.key,
            size: body.length,
            contentType,
            cacheControl,
        })
    }

    // Count target objects and record headers from successful HEAD requests for up to five copies.
    const targetItems = await listS3Objects(target)
    const verifiedSamples = []
    for (const entry of copied.slice(0, 5)) {
        const headRes = await s3Request({
            ...target,
            method: 'HEAD',
            pathname: `/${encodeS3PathSegment(target.bucket)}/${encodeS3Key(entry.key)}`,
        })
        if (!headRes.ok) {
            throw new Error(
                `Verification HEAD failed for target object "${entry.key}" (${headRes.status}).`,
            )
        }
        verifiedSamples.push({
            key: entry.key,
            size: entry.size,
            sourceContentType: entry.contentType,
            targetContentType: headRes.headers.get('content-type') || '',
            sourceCacheControl: entry.cacheControl,
            targetCacheControl: headRes.headers.get('cache-control') || '',
        })
    }

    return {
        sourceCount: items.length,
        copiedCount: copied.length,
        targetCount: targetItems.length,
        verifiedSamples,
    }
}

function runCommand(command, args, { cwd, env = {}, inherit = false } = {}) {
    return new Promise((resolve, reject) => {
        const child = spawn(command, args, {
            cwd,
            env: { ...process.env, ...env },
            stdio: inherit ? 'inherit' : ['ignore', 'pipe', 'pipe'],
        })
        let stdout = ''
        let stderr = ''
        if (!inherit) {
            child.stdout.on('data', (chunk) => {
                stdout += chunk.toString('utf8')
            })
            child.stderr.on('data', (chunk) => {
                stderr += chunk.toString('utf8')
            })
        }
        child.once('error', reject)
        child.once('close', (code) => {
            if (code === 0) resolve({ stdout, stderr })
            else {
                reject(
                    new Error(
                        `${command} ${args.join(' ')} exited with ${code}${stderr ? `:\n${stderr.slice(-2000)}` : ''}`,
                    ),
                )
            }
        })
    })
}

function runToFile(command, args, outputPath, { cwd, env = {} } = {}) {
    return new Promise((resolve, reject) => {
        const child = spawn(command, args, {
            cwd,
            env: { ...process.env, ...env },
            stdio: ['ignore', 'pipe', 'pipe'],
        })
        const chunks = []
        let stderr = ''
        child.stdout.on('data', (chunk) => chunks.push(chunk))
        child.stderr.on('data', (chunk) => {
            stderr += chunk.toString('utf8')
        })
        child.once('error', reject)
        child.once('close', async (code) => {
            if (code !== 0) {
                reject(
                    new Error(
                        `${command} ${args.join(' ')} exited with ${code}${stderr ? `:\n${stderr.slice(-2000)}` : ''}`,
                    ),
                )
                return
            }
            try {
                await writeFile(outputPath, Buffer.concat(chunks), {
                    mode: 0o600,
                })
                resolve()
            } catch (error) {
                reject(error)
            }
        })
    })
}

function formatEnvValue(value) {
    const str = String(value ?? '')
    if (/^[A-Za-z0-9_./:@=+-]+$/.test(str)) return str
    return JSON.stringify(str)
}

function buildPreservedEnvContent({ composeEnv, config, targetEnvFile }) {
    const fresh = createFreshCredentials()
    const merged = {}

    for (const key of PRESERVED_ENV_KEYS) {
        if (composeEnv[key]?.trim()) {
            merged[key] = composeEnv[key].trim()
        }
    }

    // Ensure core secrets exist even if migrating from a partial .env.
    merged.JWT_SECRET =
        merged.JWT_SECRET || config.credentials.jwtSecret || fresh.jwtSecret
    merged.ANON_KEY =
        merged.ANON_KEY || signProjectJwt(merged.JWT_SECRET, 'anon')
    merged.SERVICE_ROLE_KEY =
        merged.SERVICE_ROLE_KEY ||
        signProjectJwt(merged.JWT_SECRET, 'service_role')
    merged.MEMEX_PUBLISHABLE_KEY =
        merged.MEMEX_PUBLISHABLE_KEY ||
        config.credentials.publishableKey ||
        fresh.publishableKey
    merged.MEMEX_SECRET_KEY =
        merged.MEMEX_SECRET_KEY ||
        config.credentials.secretKey ||
        fresh.secretKey
    merged.MEMEX_STORAGE_GATEWAY_SECRET =
        merged.MEMEX_STORAGE_GATEWAY_SECRET ||
        config.credentials.storageGatewaySecret ||
        fresh.storageGatewaySecret
    merged.MEMEX_AUTH_GATEWAY_SECRET =
        merged.MEMEX_AUTH_GATEWAY_SECRET ||
        config.credentials.authGatewaySecret ||
        fresh.authGatewaySecret
    merged.POSTGRES_PASSWORD =
        merged.POSTGRES_PASSWORD ||
        config.credentials.databasePassword ||
        'postgres'
    merged.POSTGRES_DB = merged.POSTGRES_DB || config.pgDatabase || 'postgres'
    merged.POSTGRES_USER = merged.POSTGRES_USER || config.pgUser || 'postgres'
    merged.SECRET_KEY_BASE =
        merged.SECRET_KEY_BASE ||
        config.credentials.realtimeSecret ||
        fresh.realtimeSecret
    merged.REALTIME_DB_ENC_KEY =
        merged.REALTIME_DB_ENC_KEY ||
        merged.DB_ENC_KEY ||
        config.credentials.realtimeEncryptionKey ||
        fresh.realtimeEncryptionKey
    merged.DB_ENC_KEY = merged.REALTIME_DB_ENC_KEY
    merged.QDRANT_API_KEY =
        merged.QDRANT_API_KEY ||
        config.credentials.qdrantApiKey ||
        fresh.qdrantApiKey
    merged.BACKGROUND_WORKER_SERVICE_TOKEN =
        merged.BACKGROUND_WORKER_SERVICE_TOKEN ||
        config.credentials.backgroundWorkerServiceToken ||
        fresh.backgroundWorkerServiceToken

    // Launcher native paths & localhost service wiring (replaces Docker Compose hostnames).
    merged.MEMEX_LAUNCHER_MODE = 'self-hosted'
    merged.MEMEX_LAUNCHER_HOME = config.homeDir
    merged.MEMEX_LAUNCHER_CACHE_DIR = config.cacheDir
    merged.MEMEX_LAUNCHER_DATA_DIR = config.dataDir
    merged.MEMEX_LAUNCHER_STATE_DIR = config.stateDir
    merged.MEMEX_ENV_FILE = targetEnvFile
    merged.POSTGRES_HOST = '127.0.0.1'
    merged.POSTGRES_PORT = String(config.ports.postgres)
    merged.MEMEX_OBJECT_STORAGE_BACKEND =
        composeEnv.MEMEX_OBJECT_STORAGE_BACKEND?.trim() || 'posix'
    merged.MEMEX_OBJECT_STORAGE_BUCKET =
        merged.MEMEX_S3_BUCKET || config.objectStorage.bucket || 'memex'
    merged.MEMEX_OBJECT_STORAGE_REGION =
        merged.MEMEX_S3_REGION || config.objectStorage.region || 'us-east-1'
    merged.MEMEX_OBJECT_STORAGE_ACCESS_KEY_ID =
        merged.MEMEX_S3_ACCESS_KEY_ID ||
        config.objectStorage.accessKeyId ||
        fresh.objectStorageAccessKeyId
    merged.MEMEX_OBJECT_STORAGE_SECRET_ACCESS_KEY =
        merged.MEMEX_S3_SECRET_ACCESS_KEY ||
        config.objectStorage.secretAccessKey ||
        fresh.objectStorageSecretAccessKey
    // Qdrant vectors are re-synced from restored Postgres via qdrant-search-sync.
    merged.QDRANT_SYNC_ENABLED = 'true'
    merged.QDRANT_COLLECTION = merged.QDRANT_COLLECTION || 'memex_search_v1'

    const lines = [
        '# Generated by Memex launcher migrate-from-compose',
        `# Migrated at ${new Date().toISOString()}`,
        '',
        ...Object.entries(merged).map(
            ([key, value]) => `${key}=${formatEnvValue(value)}`,
        ),
        '',
    ]
    return { envText: lines.join('\n'), envMap: merged }
}

async function waitForHttp(url, { isAlive, timeoutMs = 30_000 }) {
    const deadline = Date.now() + timeoutMs
    while (isAlive() && Date.now() < deadline) {
        try {
            const res = await fetch(url, { signal: AbortSignal.timeout(2_000) })
            if (res.ok) return true
        } catch {
            // retry
        }
        await delay(250)
    }
    return false
}

async function waitForPg(
    pgIsReadyBin,
    config,
    { isAlive, timeoutMs = 60_000 },
) {
    const deadline = Date.now() + timeoutMs
    while (isAlive() && Date.now() < deadline) {
        try {
            await runCommand(pgIsReadyBin, [
                '-h',
                config.pgSocketDir,
                '-p',
                String(config.ports.postgres),
                '-U',
                config.pgUser,
                '-d',
                config.pgDatabase,
            ])
            return true
        } catch {
            await delay(250)
        }
    }
    return false
}

async function withTempProcess(
    command,
    args,
    { env, readyCheck, stopSignal = 'SIGTERM', log, name },
    fn,
) {
    const child = spawn(command, args, {
        env: { ...process.env, ...env },
        stdio: ['ignore', 'pipe', 'pipe'],
    })
    let stderr = ''
    child.stderr.on('data', (chunk) => {
        stderr += chunk.toString('utf8')
    })

    const isAlive = () =>
        child.pid !== undefined &&
        child.exitCode === null &&
        child.signalCode === null

    const stop = async () => {
        if (!isAlive()) return
        child.kill(stopSignal)
        const deadline = Date.now() + 15_000
        while (isAlive() && Date.now() < deadline) {
            await delay(150)
        }
        if (isAlive()) child.kill('SIGKILL')
    }

    try {
        await once(child, 'spawn')
        const ready = await readyCheck(isAlive)
        if (!ready || !isAlive()) {
            throw new Error(
                `Temporary ${name} did not become ready:\n${stderr.slice(-2000)}`,
            )
        }
        log(`Temporary ${name} is ready.`)
        return await fn()
    } finally {
        await stop()
    }
}

async function precreateMemexRoles(psqlBin, targetDbUrl) {
    // Ensure standard Memex/Supabase roles exist before pg_restore so GRANT and
    // RLS POLICY statements referencing them succeed on a freshly initialized cluster.
    const sql = `
DO $$
DECLARE
    role_name text;
BEGIN
    FOREACH role_name IN ARRAY ARRAY[
        'anon',
        'authenticated',
        'service_role',
        'authenticator',
        'memex_auth_service',
        'supabase_admin',
        'supabase_auth_admin',
        'supabase_storage_admin',
        'supabase_realtime_admin',
        'dashboard_user',
        'pgbouncer'
    ] LOOP
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = role_name) THEN
            EXECUTE format('CREATE ROLE %I NOLOGIN', role_name);
        END IF;
    END LOOP;
END
$$;
`
    await runCommand(psqlBin, [targetDbUrl, '-v', 'ON_ERROR_STOP=1', '-c', sql])
}

export async function migrateFromCompose({
    config,
    composeDir = null,
    targetEnvFile = null,
    sourceDbUrl = null,
    sourceS3 = null,
    skipComposeDown = false,
    log = (line) => process.stdout.write(`[launcher:migrate] ${line}\n`),
}) {
    const resolvedComposeDir = composeDir ? path.resolve(composeDir) : null
    const composeEnvPath = resolvedComposeDir
        ? path.join(resolvedComposeDir, '.env')
        : null
    const composeEnv =
        composeEnvPath && existsSync(composeEnvPath)
            ? parseEnvFile(await readFile(composeEnvPath, 'utf8'))
            : {}

    const resolvedTargetEnvFile = path.resolve(
        targetEnvFile || path.join(config.homeDir, 'memex.env'),
    )
    const migrationDir = path.join(config.stateDir, 'migration')
    const dumpFile = path.join(migrationDir, 'compose-source.pgdump')

    await mkdir(migrationDir, { recursive: true, mode: 0o700 })
    await mkdir(config.dataDir, { recursive: true, mode: 0o700 })

    // 1. Preserve secrets from Compose .env into launcher env file & credentials.json.
    const { envText, envMap } = buildPreservedEnvContent({
        composeEnv,
        config,
        targetEnvFile: resolvedTargetEnvFile,
    })
    await privateWrite(resolvedTargetEnvFile, envText)
    await privateWrite(
        path.join(config.stateDir, 'credentials.json'),
        `${JSON.stringify(
            {
                jwtSecret: envMap.JWT_SECRET,
                anonKey: envMap.ANON_KEY,
                serviceKey: envMap.SERVICE_ROLE_KEY,
                publishableKey: envMap.MEMEX_PUBLISHABLE_KEY,
                secretKey: envMap.MEMEX_SECRET_KEY,
                storageGatewaySecret: envMap.MEMEX_STORAGE_GATEWAY_SECRET,
                authGatewaySecret: envMap.MEMEX_AUTH_GATEWAY_SECRET,
                databasePassword: envMap.POSTGRES_PASSWORD,
                realtimeSecret: envMap.SECRET_KEY_BASE,
                realtimeEncryptionKey: envMap.REALTIME_DB_ENC_KEY,
                qdrantApiKey: envMap.QDRANT_API_KEY,
                backgroundWorkerServiceToken:
                    envMap.BACKGROUND_WORKER_SERVICE_TOKEN,
                objectStorageAccessKeyId:
                    envMap.MEMEX_OBJECT_STORAGE_ACCESS_KEY_ID,
                objectStorageSecretAccessKey:
                    envMap.MEMEX_OBJECT_STORAGE_SECRET_ACCESS_KEY,
            },
            null,
            2,
        )}\n`,
    )
    log(`Preserved secrets into ${resolvedTargetEnvFile}.`)

    const { resolveBin } = await resolveInstalledBinaries(config)
    const initdbBin = await resolveBin('postgres', 'initdb')
    const postgresBin = await resolveBin('postgres', 'postgres')
    const pgIsReadyBin = await resolveBin('postgres', 'pg_isready')
    const psqlBin = await resolveBin('postgres', 'psql')
    const pgDumpBin = await resolveBin('postgres', 'pg_dump')
    const pgRestoreBin = await resolveBin('postgres', 'pg_restore')
    const versitygwBin = await resolveBin('versitygw', 'versitygw')

    // 2. Read-only pg_dump (custom format -Fc) from Compose Postgres.
    if (sourceDbUrl) {
        log(
            `Dumping source Postgres (custom format, read-only) to ${dumpFile}...`,
        )
        await runCommand(pgDumpBin, [
            '--format=custom',
            '--no-owner',
            '--file',
            dumpFile,
            sourceDbUrl,
        ])
    } else if (resolvedComposeDir) {
        const composeFile = path.join(resolvedComposeDir, 'docker-compose.yml')
        if (!existsSync(composeFile)) {
            throw new Error(
                `Compose file not found at ${composeFile}. Pass --compose-dir or --source-db-url.`,
            )
        }
        const pgUser = composeEnv.POSTGRES_USER?.trim() || 'postgres'
        const pgDb = composeEnv.POSTGRES_DB?.trim() || 'postgres'
        log(
            `Dumping Compose Postgres service "db" (custom format, read-only) to ${dumpFile}...`,
        )
        await runToFile(
            'docker',
            [
                'compose',
                '-f',
                composeFile,
                ...(existsSync(composeEnvPath)
                    ? ['--env-file', composeEnvPath]
                    : []),
                'exec',
                '-T',
                'db',
                'pg_dump',
                '-U',
                pgUser,
                '-d',
                pgDb,
                '--format=custom',
                '--no-owner',
            ],
            dumpFile,
        )
    } else {
        throw new Error(
            'Either --compose-dir or --source-db-url is required for migrate-from-compose.',
        )
    }

    // 3. Initialize target launcher Postgres and restore dump + run migrate.mjs.
    const targetPgUser = envMap.POSTGRES_USER
    const targetPgDb = envMap.POSTGRES_DB
    const targetPgPassword = envMap.POSTGRES_PASSWORD
    const targetDbUrl = `postgresql://${encodeURIComponent(targetPgUser)}:${encodeURIComponent(targetPgPassword)}@127.0.0.1:${config.ports.postgres}/${targetPgDb}?connect_timeout=5`

    if (!existsSync(path.join(config.pgDataDir, 'PG_VERSION'))) {
        await mkdir(config.pgDataDir, { recursive: true, mode: 0o700 })
        const pwFile = path.join(config.stateDir, '.pg-init-pw')
        await writeFile(pwFile, `${targetPgPassword}\n`, { mode: 0o600 })
        try {
            log(
                `Initializing target Postgres 17 cluster at ${config.pgDataDir}...`,
            )
            await runCommand(initdbBin, [
                '-D',
                config.pgDataDir,
                '-U',
                targetPgUser,
                '--auth-host=scram-sha-256',
                '--auth-local=trust',
                '--encoding=UTF8',
                '--locale=C',
                '--pwfile',
                pwFile,
            ])
        } finally {
            await rm(pwFile, { force: true }).catch(() => {})
        }
    } else {
        log(
            `Target Postgres cluster already initialized at ${config.pgDataDir}.`,
        )
    }

    await assertPortAvailable(config.ports.postgres, 'target Postgres', config)
    const pgSocketDir = await mkdtemp(path.join(config.stateDir, 'pg-'))
    const dbVerification = await withTempProcess(
        postgresBin,
        [
            '-D',
            config.pgDataDir,
            '-h',
            '127.0.0.1',
            '-p',
            String(config.ports.postgres),
            '-k',
            pgSocketDir,
            '-c',
            'wal_level=logical',
            '-c',
            'output_plugin_libraries=pgoutput,test_decoding,wal2json',
            '-c',
            'shared_preload_libraries=pg_cron',
            '-c',
            `cron.database_name=${targetPgDb}`,
        ],
        {
            name: 'target Postgres',
            env: { PGDATA: config.pgDataDir },
            stopSignal: 'SIGINT',
            log,
            readyCheck: (isAlive) =>
                waitForPg(
                    pgIsReadyBin,
                    {
                        ...config,
                        pgSocketDir,
                        pgUser: targetPgUser,
                        pgDatabase: targetPgDb,
                    },
                    { isAlive },
                ),
        },
        async () => {
            await precreateMemexRoles(psqlBin, targetDbUrl)
            log(
                `Restoring ${dumpFile} into target Postgres (port ${config.ports.postgres})...`,
            )
            // pg_restore may emit benign warnings for pre-existing public schema or
            // extension comments; inspect exit code and verify restored tables below.
            const restoreResult = await new Promise((resolve, reject) => {
                const child = spawn(
                    pgRestoreBin,
                    [
                        '--dbname',
                        targetDbUrl,
                        '--no-owner',
                        '--role',
                        targetPgUser,
                        dumpFile,
                    ],
                    {
                        env: { ...process.env, LC_ALL: 'C', PG_COLOR: 'never' },
                        stdio: ['ignore', 'ignore', 'pipe'],
                    },
                )
                let stderr = ''
                child.stderr.on('data', (chunk) => {
                    stderr += chunk.toString('utf8')
                })
                child.once('error', reject)
                child.once('close', (code, signal) =>
                    resolve({ code, signal, stderr }),
                )
            })
            if (restoreResult.code !== 0) {
                const queryErrors = restoreResult.stderr
                    .split(/\r?\n/)
                    .filter((line) =>
                        line.startsWith(
                            'pg_restore: error: could not execute query: ERROR:',
                        ),
                    )
                const ignoredErrorCount = Number(
                    restoreResult.stderr.match(
                        /^pg_restore: warning: errors ignored on restore: (\d+)$/m,
                    )?.[1],
                )
                const onlyBenignErrors =
                    restoreResult.code === 1 &&
                    queryErrors.length > 0 &&
                    queryErrors.length === ignoredErrorCount &&
                    queryErrors.every((line) =>
                        /ERROR:\s+(?:schema "public" already exists|extension "plpgsql" already exists|must be owner of extension \S+)\s*$/.test(
                            line,
                        ),
                    )
                if (!onlyBenignErrors) {
                    throw new Error(
                        `pg_restore failed (exit ${restoreResult.code}, signal ${restoreResult.signal}):\n${restoreResult.stderr.slice(-4000)}`,
                    )
                }
                log(
                    `pg_restore completed with benign pre-existing schema/extension warnings (exit ${restoreResult.code}).`,
                )
            } else {
                log('pg_restore completed cleanly (exit 0).')
            }

            log(
                'Running server/scripts/database/migrate.mjs against restored database...',
            )
            await runCommand(
                config.nodeBin,
                [
                    path.join(
                        config.repoRoot,
                        'server/scripts/database/migrate.mjs',
                    ),
                    '--database-url',
                    targetDbUrl,
                ],
                {
                    cwd: config.repoRoot,
                    env: {
                        JWT_SECRET: envMap.JWT_SECRET,
                        MEMEX_AUTH_DATABASE_PASSWORD:
                            envMap.MEMEX_AUTH_DATABASE_PASSWORD ?? '',
                        MEMEX_REST_DATABASE_PASSWORD:
                            envMap.MEMEX_REST_DATABASE_PASSWORD ?? '',
                        MEMEX_STATE_ROOT: config.stateDir,
                        MEMEX_MIGRATIONS_DIR: path.join(
                            config.repoRoot,
                            'server/database/migrations',
                        ),
                        MEMEX_AUTH_PROVISION_SQL: path.join(
                            config.repoRoot,
                            'server/services/railway/auth/provision-role.sql',
                        ),
                    },
                    inherit: true,
                },
            )

            const { stdout: tableCountOut } = await runCommand(psqlBin, [
                targetDbUrl,
                '-Atc',
                "SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public'",
            ])
            const { stdout: migCountOut } = await runCommand(psqlBin, [
                targetDbUrl,
                '-Atc',
                'SELECT count(*) FROM memex_migrations.ledger',
            ]).catch(() => ({ stdout: '0' }))

            return {
                publicTables: Number(tableCountOut.trim() || 0),
                appliedMigrations: Number(migCountOut.trim() || 0),
            }
        },
    ).finally(() => rm(pgSocketDir, { recursive: true, force: true }))
    log(
        `Verified target Postgres: ${dbVerification.publicTables} public tables, ${dbVerification.appliedMigrations} recorded migrations.`,
    )

    // 4. Copy objects Garage -> versitygw (S3-to-S3, preserving Content-Type and Cache-Control).
    const resolvedSourceS3 = sourceS3 || {
        endpoint:
            composeEnv.MEMEX_S3_ENDPOINT?.trim() || 'http://127.0.0.1:3900',
        region: composeEnv.MEMEX_S3_REGION?.trim() || 'garage',
        bucket: composeEnv.MEMEX_S3_BUCKET?.trim() || 'memex-media',
        accessKeyId: composeEnv.MEMEX_S3_ACCESS_KEY_ID?.trim() || '',
        secretAccessKey: composeEnv.MEMEX_S3_SECRET_ACCESS_KEY?.trim() || '',
    }

    let objectCopyResult = null
    if (resolvedSourceS3.accessKeyId && resolvedSourceS3.secretAccessKey) {
        const targetPosixDir = config.objectStorage.posix.dir
        const targetBucket = envMap.MEMEX_OBJECT_STORAGE_BUCKET
        await mkdir(path.join(targetPosixDir, targetBucket), {
            recursive: true,
            mode: 0o700,
        })
        const targetS3 = {
            endpoint: `http://127.0.0.1:${config.ports.objectStorage}`,
            region: envMap.MEMEX_OBJECT_STORAGE_REGION,
            bucket: targetBucket,
            accessKeyId: envMap.MEMEX_OBJECT_STORAGE_ACCESS_KEY_ID,
            secretAccessKey: envMap.MEMEX_OBJECT_STORAGE_SECRET_ACCESS_KEY,
        }

        objectCopyResult = await withTempProcess(
            versitygwBin,
            [
                '--port',
                `127.0.0.1:${config.ports.objectStorage}`,
                '--region',
                targetS3.region,
                '--health',
                '/healthz',
                'posix',
                targetPosixDir,
            ],
            {
                name: 'target versitygw',
                env: {
                    ROOT_ACCESS_KEY_ID: targetS3.accessKeyId,
                    ROOT_SECRET_ACCESS_KEY: targetS3.secretAccessKey,
                },
                log,
                readyCheck: (isAlive) =>
                    waitForHttp(`${targetS3.endpoint}/healthz`, { isAlive }),
            },
            async () =>
                copyS3Objects({
                    source: resolvedSourceS3,
                    target: targetS3,
                    log,
                }),
        )
        log(
            `Copied ${objectCopyResult.copiedCount}/${objectCopyResult.sourceCount} object(s) to versitygw (target count: ${objectCopyResult.targetCount}).`,
        )
    } else {
        log(
            'Source S3 credentials not provided; skipping Garage -> versitygw object copy.',
        )
    }

    // 5. Qdrant strategy (documented decision):
    // Re-sync via qdrant-search-sync worker rather than copying raw Qdrant storage files.
    // Evidence: Compose runs qdrant v1.19.1 inside a named Docker volume while launcher
    // pins v1.20.2; Postgres is the source of truth and qdrant-search-sync performs
    // idempotent backfill (advanceBackfill + namedEntitiesSync.backfill) when
    // QDRANT_SYNC_ENABLED=true without risking cross-version storage corruption.
    log(
        'Qdrant migration strategy: re-sync via qdrant-search-sync background worker (QDRANT_SYNC_ENABLED=true; Postgres is source of truth; avoids v1.19.1 -> v1.20.2 raw storage copy).',
    )

    // 6. Cutover: docker compose down WITHOUT -v (preserves volumes for rollback).
    let composeStopped = false
    if (!skipComposeDown && resolvedComposeDir) {
        const composeFile = path.join(resolvedComposeDir, 'docker-compose.yml')
        if (existsSync(composeFile)) {
            log(
                'Stopping Docker Compose stack with `docker compose down` (WITHOUT -v; volumes preserved for rollback)...',
            )
            await runCommand(
                'docker',
                [
                    'compose',
                    '-f',
                    composeFile,
                    ...(existsSync(composeEnvPath)
                        ? ['--env-file', composeEnvPath]
                        : []),
                    'down',
                ],
                { inherit: true },
            )
            composeStopped = true
        }
    } else {
        log('Skipping `docker compose down` (--skip-compose-down set).')
    }

    return {
        targetEnvFile: resolvedTargetEnvFile,
        dumpFile,
        dbVerification,
        objectCopyResult,
        qdrantStrategy: 'resync-via-qdrant-search-sync',
        composeStopped,
    }
}
