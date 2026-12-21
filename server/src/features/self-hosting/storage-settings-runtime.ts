import { randomUUID } from 'node:crypto'
import { readFile, rename, rm, writeFile } from 'node:fs/promises'
import { z } from 'zod'
import type { InstanceStorageSettings } from '@app/common/features/self-hosting/storage-settings'
import {
    buildObjectStorageEnvironment,
    parseEnvFile,
    updateEnvironment,
} from '../../../launcher/storage-environment.mjs'
import { RequestBodyError } from './http'

const field = z
    .string()
    .trim()
    .min(1)
    .max(2048)
    .regex(/^[^\p{Cc}"\\]+$/u)
export const instanceS3FieldsSchema = z.object({
    endpoint: field.url().refine((value) => {
        if (!URL.canParse(value)) return false
        const url = new URL(value)
        return (
            ['http:', 'https:'].includes(url.protocol) &&
            !url.username &&
            !url.password &&
            !url.search &&
            !url.hash
        )
    }),
    bucket: field.regex(/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/),
    region: field.regex(/^[a-zA-Z0-9-]+$/),
    accessKeyId: field,
    secretAccessKey: field,
})
const storageUpdateSchema = z.discriminatedUnion('mode', [
    z.object({ mode: z.literal('local') }),
    z.object({ mode: z.literal('s3') }).extend(instanceS3FieldsSchema.shape),
])

export function createStorageSettingsRuntime(env = process.env) {
    const envPath =
        env.MEMEX_RUNTIME_MODE === 'self-hosted'
            ? env.MEMEX_ENV_FILE
            : undefined
    const activeRevision = env.MEMEX_STORAGE_SETTINGS_REVISION || undefined

    const snapshot = (saved: NodeJS.ProcessEnv): InstanceStorageSettings => {
        const backend = saved.MEMEX_OBJECT_STORAGE_BACKEND
        const mode =
            backend === 'posix'
                ? 'local'
                : backend === 's3' || env.MEMEX_OBJECT_STORAGE_BACKEND === 's3'
                  ? 's3'
                  : 'local'
        return {
            mode,
            endpoint:
                mode === 's3'
                    ? (saved.MEMEX_OBJECT_STORAGE_S3_ENDPOINT ?? '')
                    : '',
            bucket:
                mode === 's3'
                    ? (saved.MEMEX_OBJECT_STORAGE_S3_BUCKET ?? '')
                    : '',
            region:
                mode === 's3'
                    ? (saved.MEMEX_OBJECT_STORAGE_S3_REGION ?? '')
                    : '',
            editable: !!envPath,
            restartRequired:
                !!envPath &&
                activeRevision !== saved.MEMEX_STORAGE_SETTINGS_REVISION,
        }
    }

    return {
        async read(): Promise<InstanceStorageSettings> {
            if (!envPath) return snapshot(env)
            return snapshot(parseEnvFile(await readFile(envPath, 'utf8')))
        },
        async save(input: unknown): Promise<InstanceStorageSettings> {
            if (!envPath) {
                throw new RequestBodyError(
                    'This deployment manages its own storage configuration.',
                    409,
                )
            }
            const result = storageUpdateSchema.safeParse(input)
            if (!result.success) {
                throw new RequestBodyError(
                    'Enter a valid S3 endpoint, bucket, region, and credentials.',
                    400,
                )
            }
            const settings = result.data
            const source = await readFile(envPath, 'utf8')
            const current = parseEnvFile(source)
            const s3 = settings.mode === 's3' ? settings : null
            const { MEMEX_OBJECT_STORAGE_URL, MEMEX_S3_ENDPOINT, ...storage } =
                buildObjectStorageEnvironment(
                    {
                        storageMode: settings.mode,
                        s3Endpoint: s3?.endpoint ?? '',
                        s3Bucket: s3?.bucket ?? '',
                        s3Region: s3?.region ?? '',
                        s3AccessKeyId: s3?.accessKeyId ?? '',
                        s3SecretAccessKey: s3?.secretAccessKey ?? '',
                    },
                    current,
                )
            const revision = randomUUID()
            const values = {
                ...storage,
                MEMEX_STORAGE_MODE: settings.mode,
                MEMEX_STORAGE_SETTINGS_REVISION: revision,
            }
            const temporary = `${envPath}.${revision}.tmp`
            try {
                await writeFile(temporary, updateEnvironment(source, values), {
                    flag: 'wx',
                    mode: 0o600,
                })
                await rename(temporary, envPath)
            } finally {
                await rm(temporary, { force: true })
            }
            return snapshot({ ...current, ...values })
        },
    }
}
