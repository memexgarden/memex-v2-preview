/* global AbortSignal, Buffer, URL */
import { createWriteStream } from 'node:fs'
import {
    access,
    constants,
    copyFile,
    open,
    readFile,
    rename,
    rm,
    stat,
    writeFile,
} from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'
import { pipeline } from 'node:stream/promises'
import { randomUUID } from 'node:crypto'

// Where finished backup archives go: the admin picks an S3 bucket or a folder
// in Settings, and the server saves it as backup-settings.json in the state folder.

const S3_PREFIX = 'memex-backups/'
const S3_PART_BYTES = 64 * 1024 * 1024

const S3_ERROR_MESSAGES = {
    InvalidAccessKeyId: 'The storage does not know this access key ID.',
    SignatureDoesNotMatch: 'The secret access key is wrong.',
    NoSuchBucket: 'This bucket does not exist.',
    AccessDenied: 'These keys are not allowed to write to this bucket.',
    ENOTFOUND: 'The S3 endpoint could not be found.',
    ECONNREFUSED: 'The S3 endpoint refused the connection.',
    TimeoutError: 'The S3 endpoint did not answer in time.',
}

function archiveName(backupId) {
    return `${backupId}.tar.gz.enc`
}

function folderLocation(settings) {
    const target = (name) => path.join(settings.folder, name)
    const assertFolder = async () => {
        const info = await stat(settings.folder).catch(() => null)
        // Never create it: an unmounted drive would fill the server's own disk.
        if (!info?.isDirectory()) {
            throw new Error('This folder does not exist on the server.')
        }
        await access(settings.folder, constants.W_OK).catch(() => {
            throw new Error('Memex is not allowed to write to this folder.')
        })
    }
    return {
        id: `folder:${path.resolve(settings.folder)}`,
        async test() {
            await assertFolder()
            const probe = target(`.memex-write-test-${randomUUID()}`)
            try {
                await writeFile(probe, 'memex', { flag: 'wx', mode: 0o600 })
            } finally {
                await rm(probe, { force: true })
            }
        },
        async upload(backupId, source) {
            await assertFolder()
            const temporary = target(`${archiveName(backupId)}.tmp`)
            try {
                await copyFile(source, temporary)
                await rename(temporary, target(archiveName(backupId)))
            } finally {
                await rm(temporary, { force: true })
            }
        },
        async download(backupId, destination) {
            await copyFile(target(archiveName(backupId)), destination)
        },
        async remove(backupId) {
            await assertFolder()
            await rm(target(archiveName(backupId)), { force: true })
        },
    }
}

function s3Location(settings, installRoot) {
    // The storage gateway is the installed package that brings the S3 client.
    const require = createRequire(
        path.join(
            installRoot,
            'server/services/railway/storage-gateway/package.json',
        ),
    )
    const sdk = require('@aws-sdk/client-s3')
    const s3 = new sdk.S3Client({
        endpoint: settings.endpoint,
        region: settings.region,
        forcePathStyle: true,
        credentials: {
            accessKeyId: settings.accessKeyId,
            secretAccessKey: settings.secretAccessKey,
        },
        // Many S3-compatible stores reject the SDK's default trailing checksums.
        requestChecksumCalculation: 'WHEN_REQUIRED',
        responseChecksumValidation: 'WHEN_REQUIRED',
    })
    const send = async (command, timeoutMs = 30_000) => {
        try {
            return await s3.send(command, {
                abortSignal: AbortSignal.timeout(timeoutMs),
            })
        } catch (error) {
            const known =
                S3_ERROR_MESSAGES[error?.name] ?? S3_ERROR_MESSAGES[error?.code]
            throw new Error(
                known ??
                    `The storage returned an error: ${error instanceof Error ? error.message : String(error)}`,
                { cause: error },
            )
        }
    }
    const object = (name) => ({
        Bucket: settings.bucket,
        Key: `${S3_PREFIX}${name}`,
    })
    const partTimeoutMs = 10 * 60_000

    return {
        id: `s3:${new URL(settings.endpoint).origin}/${settings.bucket}`,
        async test() {
            const probe = object(`.memex-write-test-${randomUUID()}`)
            await send(new sdk.PutObjectCommand({ ...probe, Body: 'memex' }))
            await send(new sdk.DeleteObjectCommand(probe))
        },
        async upload(backupId, source) {
            const target = object(archiveName(backupId))
            const { size } = await stat(source)
            if (size <= S3_PART_BYTES) {
                await send(
                    new sdk.PutObjectCommand({
                        ...target,
                        Body: await readFile(source),
                    }),
                    partTimeoutMs,
                )
                return
            }
            const { UploadId } = await send(
                new sdk.CreateMultipartUploadCommand(target),
            )
            const file = await open(source, 'r')
            try {
                const parts = []
                for (let offset = 0; offset < size; offset += S3_PART_BYTES) {
                    const length = Math.min(S3_PART_BYTES, size - offset)
                    const body = Buffer.alloc(length)
                    let filled = 0
                    while (filled < length) {
                        const { bytesRead } = await file.read(
                            body,
                            filled,
                            length - filled,
                            offset + filled,
                        )
                        if (bytesRead === 0) {
                            throw new Error('The backup archive is incomplete.')
                        }
                        filled += bytesRead
                    }
                    const PartNumber = parts.length + 1
                    const { ETag } = await send(
                        new sdk.UploadPartCommand({
                            ...target,
                            UploadId,
                            PartNumber,
                            Body: body,
                        }),
                        partTimeoutMs,
                    )
                    parts.push({ ETag, PartNumber })
                }
                await send(
                    new sdk.CompleteMultipartUploadCommand({
                        ...target,
                        UploadId,
                        MultipartUpload: { Parts: parts },
                    }),
                    partTimeoutMs,
                )
            } catch (error) {
                // The upload error is the one to report; unfinished parts cost space.
                await send(
                    new sdk.AbortMultipartUploadCommand({
                        ...target,
                        UploadId,
                    }),
                ).catch(() => undefined)
                throw error
            } finally {
                await file.close()
            }
        },
        async download(backupId, destination) {
            const { Body } = await send(
                new sdk.GetObjectCommand(object(archiveName(backupId))),
                60 * 60_000,
            )
            await pipeline(
                Body,
                createWriteStream(destination, { mode: 0o600 }),
            )
        },
        async remove(backupId) {
            await send(
                new sdk.DeleteObjectCommand(object(archiveName(backupId))),
            )
        },
    }
}

/** The location behind saved settings, or null when backups are off. */
export function createBackupLocation(settings, installRoot) {
    if (settings?.mode === 'folder') return folderLocation(settings)
    if (settings?.mode === 's3') return s3Location(settings, installRoot)
    return null
}

/** The saved settings; null until an admin sets up backups. */
export async function readBackupSettings(stateRoot) {
    try {
        return JSON.parse(
            await readFile(
                path.join(stateRoot, 'backup-settings.json'),
                'utf8',
            ),
        )
    } catch (error) {
        if (error?.code === 'ENOENT') return null
        throw error
    }
}
