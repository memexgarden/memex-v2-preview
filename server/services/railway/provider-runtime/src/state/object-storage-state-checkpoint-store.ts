import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join, relative } from 'node:path'
import { promisify } from 'node:util'
import { gunzip, gzip } from 'node:zlib'
import type { ObjectStorageServiceInterface } from '@app/common/features/object-storage/service'
import { RuntimeEncryption } from '../security/encryption'
import type {
    NativeStateCheckpoint,
    NativeStateCheckpointStore,
} from './native-state-home'

interface StateBundle {
    version: 1
    files: Array<{ path: string; content: string }>
}

interface EncryptedStateBundle {
    ciphertext: string
    iv: string
    compression?: string
}

const gzipAsync = promisify(gzip)
const gunzipAsync = promisify(gunzip)
const TRANSIENT_ROOT_ENTRIES = new Set(['.cache', '.tmp', 'tmp'])
const MAX_CHECKPOINT_UPLOAD_BYTES = 45 * 1024 * 1024

export class ObjectStorageNativeStateCheckpointStore implements NativeStateCheckpointStore {
    constructor(
        private readonly objectStorage: ObjectStorageServiceInterface,
        private readonly encryption: RuntimeEncryption,
        private readonly bucket = 'ai-runtime-state',
    ) {}

    async restore(
        checkpoint: NativeStateCheckpoint,
        destination: string,
    ): Promise<void> {
        const { data, error } = await this.objectStorage.download({
            bucket: this.bucket,
            path: checkpoint.objectPath,
        })
        if (error || !data) {
            throw new Error(
                error?.message ?? 'State bundle could not be downloaded',
            )
        }
        const encrypted = JSON.parse(await data.text()) as EncryptedStateBundle
        const decrypted = this.encryption.decrypt(encrypted)
        if (encrypted.compression && encrypted.compression !== 'gzip') {
            throw new Error('State bundle uses unsupported compression')
        }
        const cleartext =
            encrypted.compression === 'gzip'
                ? await gunzipAsync(decrypted)
                : decrypted
        if (
            checkpoint.checksum &&
            createHash('sha256').update(cleartext).digest('hex') !==
                checkpoint.checksum
        ) {
            throw new Error('State bundle checksum mismatch')
        }
        const bundle = JSON.parse(cleartext.toString('utf8')) as StateBundle
        for (const file of bundle.files) {
            if (
                !file.path ||
                file.path.startsWith('/') ||
                file.path.split(/[\\/]/).includes('..')
            ) {
                throw new Error('State bundle contains an unsafe path')
            }
            const target = join(destination, file.path)
            await mkdir(dirname(target), { recursive: true })
            await writeFile(target, Buffer.from(file.content, 'base64'))
        }
    }

    async capture(params: {
        sessionId: string
        source: string
        nextGeneration: number
        excludeRootFiles?: readonly string[]
    }): Promise<NativeStateCheckpoint> {
        const bundle: StateBundle = {
            version: 1,
            files: await this.readFiles(params.source, params.excludeRootFiles),
        }
        const cleartext = Buffer.from(JSON.stringify(bundle))
        const compressed = await gzipAsync(cleartext)
        const encrypted: EncryptedStateBundle = {
            ...this.encryption.encrypt(compressed),
            compression: 'gzip',
        }
        const uploadBody = JSON.stringify(encrypted)
        const uploadBytes = Buffer.byteLength(uploadBody)
        if (uploadBytes > MAX_CHECKPOINT_UPLOAD_BYTES) {
            throw new Error(
                `Provider state checkpoint is too large to upload (${uploadBytes} bytes across ${bundle.files.length} files)`,
            )
        }
        const objectPath = `${params.sessionId}/${params.nextGeneration}-${randomUUID()}.json.enc`
        const { error } = await this.objectStorage.upload({
            bucket: this.bucket,
            path: objectPath,
            body: uploadBody,
            contentType: 'application/json',
            upsert: false,
        })
        if (error) {
            throw new Error(
                `State checkpoint upload failed (${uploadBytes} bytes across ${bundle.files.length} files): ${error.message}`,
            )
        }
        return {
            objectPath,
            generation: params.nextGeneration,
            checksum: createHash('sha256').update(cleartext).digest('hex'),
        }
    }

    private async readFiles(
        root: string,
        excludeRootFiles: readonly string[] = [],
    ): Promise<StateBundle['files']> {
        const files: StateBundle['files'] = []
        const visit = async (directory: string): Promise<void> => {
            for (const entry of await readdir(directory, {
                withFileTypes: true,
            })) {
                const path = join(directory, entry.name)
                const relativePath = relative(root, path)
                const rootEntry = relativePath.split(/[\\/]/, 1)[0]
                if (TRANSIENT_ROOT_ENTRIES.has(rootEntry)) continue
                if (excludeRootFiles.includes(relativePath)) continue
                if (entry.isDirectory()) await visit(path)
                else if (entry.isFile()) {
                    files.push({
                        path: relativePath,
                        content: (await readFile(path)).toString('base64'),
                    })
                }
            }
        }
        await visit(root)
        return files
    }
}
