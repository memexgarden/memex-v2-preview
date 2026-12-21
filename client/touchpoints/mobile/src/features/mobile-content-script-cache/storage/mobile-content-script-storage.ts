import type {
    MobileContentScriptCacheEnvelope,
    MobileContentScriptCacheMetadata,
} from '../types'
import type {
    MobileContentScriptChunkKey,
    MobileContentScriptSourceFileStorage,
    MobileContentScriptSourceLocation,
    MobileContentScriptStorageDeps,
    MobileContentScriptStorageInterface,
} from './types'

export type {
    MobileContentScriptAsyncStorage,
    MobileContentScriptChunkKey,
    MobileContentScriptSourceFileStorage,
    MobileContentScriptSourceLocation,
    MobileContentScriptStorageDeps,
    MobileContentScriptStorageInterface,
} from './types'

const CACHE_METADATA_KEY = 'memex-mobile-content-script-cache-v1'
const CACHE_SOURCE_DIRECTORY_NAME = 'memex-mobile-content-script-cache'

function parseStoredEnvelope(
    value: string | null,
): MobileContentScriptCacheEnvelope {
    if (!value) {
        return {}
    }

    try {
        const parsed = JSON.parse(value)
        if (!parsed || typeof parsed !== 'object') {
            return {}
        }
        return parsed as MobileContentScriptCacheEnvelope
    } catch {
        return {}
    }
}

function getCacheSourceDirectoryUri(
    fileStorage: MobileContentScriptSourceFileStorage,
    instanceScope?: string,
): string | null {
    if (!fileStorage.cacheDirectory) {
        return null
    }

    const cacheDirectory = fileStorage.cacheDirectory.replace(/\/$/, '')
    const directory = `${cacheDirectory}/${CACHE_SOURCE_DIRECTORY_NAME}/`
    return instanceScope ? `${directory}${instanceScope}/` : directory
}

function hashSmallIdentifier(value: string): string {
    let hash = 0x811c9dc5
    for (let index = 0; index < value.length; index += 1) {
        hash ^= value.charCodeAt(index)
        hash = Math.imul(hash, 0x01000193)
    }
    return (hash >>> 0).toString(36)
}

function sanitizeSourceFileNamePart(value: string): string {
    const sanitized = value.replace(/[^a-zA-Z0-9.-]/g, '-').replace(/-+/g, '-')
    return sanitized.slice(0, 80) || 'runtime'
}

function getCacheSourceFileUri(params: {
    fileStorage: MobileContentScriptSourceFileStorage
    instanceScope?: string
    metadata: Pick<MobileContentScriptCacheMetadata, 'version' | 'scriptUrl'>
}): string | null {
    const directoryUri = getCacheSourceDirectoryUri(
        params.fileStorage,
        params.instanceScope,
    )
    if (!directoryUri) {
        return null
    }

    const fileName = [
        sanitizeSourceFileNamePart(params.metadata.version),
        hashSmallIdentifier(
            `${params.metadata.version}:${params.metadata.scriptUrl}`,
        ),
    ].join('-')
    return `${directoryUri}${fileName}.js`
}

// Drawer chunks live in one folder per runtime version, so dropping a version
// deletes its chunks in one go.
function getChunkDirectoryUri(params: {
    fileStorage: MobileContentScriptSourceFileStorage
    instanceScope?: string
    version: string
}): string | null {
    const directoryUri = getCacheSourceDirectoryUri(
        params.fileStorage,
        params.instanceScope,
    )
    if (!directoryUri) {
        return null
    }
    const versionDirectory = [
        sanitizeSourceFileNamePart(params.version),
        hashSmallIdentifier(params.version),
    ].join('-')
    return `${directoryUri}chunks/${versionDirectory}/`
}

function getChunkFileUri(directoryUri: string, chunkId: string): string {
    const fileName = [
        sanitizeSourceFileNamePart(chunkId.split('/').pop() ?? chunkId),
        hashSmallIdentifier(chunkId),
    ].join('-')
    return `${directoryUri}${fileName}.js`
}

export class MobileContentScriptStorage implements MobileContentScriptStorageInterface {
    private readonly cacheMetadataKey: string

    constructor(private readonly deps: MobileContentScriptStorageDeps) {
        this.cacheMetadataKey =
            deps.cacheMetadataKey ??
            (deps.instanceScope
                ? `${CACHE_METADATA_KEY}:${deps.instanceScope}`
                : CACHE_METADATA_KEY)
    }

    async readEnvelope(): Promise<MobileContentScriptCacheEnvelope> {
        return parseStoredEnvelope(
            await this.deps.asyncStorage.getItem(this.cacheMetadataKey),
        )
    }

    async readSource(
        metadata: MobileContentScriptSourceLocation,
    ): Promise<string | null> {
        if (typeof metadata.source === 'string' && metadata.source.trim()) {
            return metadata.source
        }
        if (!metadata.sourceFileUri || !this.deps.sourceFileStorage) {
            return null
        }

        try {
            const source = await this.deps.sourceFileStorage.readAsStringAsync(
                metadata.sourceFileUri,
            )
            return source.trim() ? source : null
        } catch {
            return null
        }
    }

    async writeEnvelope(
        envelope: MobileContentScriptCacheEnvelope,
    ): Promise<MobileContentScriptCacheEnvelope> {
        const preparedEnvelope = {
            current: await this.prepareMetadataForStorage(envelope.current),
            previous: await this.prepareMetadataForStorage(envelope.previous),
            lastCheckedAt: envelope.lastCheckedAt,
        }
        await this.deps.asyncStorage.setItem(
            this.cacheMetadataKey,
            JSON.stringify(preparedEnvelope),
        )
        return preparedEnvelope
    }

    async hasChunkSource(key: MobileContentScriptChunkKey): Promise<boolean> {
        const fileUri = this.getChunkFileUri(key)
        if (!fileUri || !this.deps.sourceFileStorage) {
            return false
        }
        const info = await this.deps.sourceFileStorage.getInfoAsync(fileUri)
        return info.exists
    }

    async readChunkSource(
        key: MobileContentScriptChunkKey,
    ): Promise<string | null> {
        return this.readSource({
            sourceFileUri: this.getChunkFileUri(key) ?? undefined,
        })
    }

    async writeChunkSource(
        key: MobileContentScriptChunkKey,
        source: string,
    ): Promise<void> {
        const fileStorage = this.requireSourceFileStorage()
        const directoryUri = getChunkDirectoryUri({
            fileStorage,
            instanceScope: this.deps.instanceScope,
            version: key.version,
        })
        if (!directoryUri) {
            throw new Error('Mobile sidebar chunk cache has no directory')
        }
        await fileStorage.makeDirectoryAsync(directoryUri, {
            intermediates: true,
        })
        await fileStorage.writeAsStringAsync(
            getChunkFileUri(directoryUri, key.chunkId),
            source,
        )
    }

    async deleteChunkSources(version: string): Promise<void> {
        if (!this.deps.sourceFileStorage) {
            return
        }
        const directoryUri = getChunkDirectoryUri({
            fileStorage: this.deps.sourceFileStorage,
            instanceScope: this.deps.instanceScope,
            version,
        })
        if (directoryUri) {
            await this.deps.sourceFileStorage.deleteAsync(directoryUri, {
                idempotent: true,
            })
        }
    }

    async deleteRuntimeSources(
        metadata: MobileContentScriptCacheMetadata,
    ): Promise<void> {
        const fileStorage = this.deps.sourceFileStorage
        if (!fileStorage) {
            return
        }

        const fileUris = new Set([
            metadata.sourceFileUri,
            metadata.drawer?.sourceFileUri,
        ])
        await Promise.all([
            this.deleteChunkSources(metadata.version),
            ...Array.from(fileUris, (fileUri) =>
                fileUri
                    ? fileStorage.deleteAsync(fileUri, { idempotent: true })
                    : undefined,
            ),
        ])
    }

    private getChunkFileUri(key: MobileContentScriptChunkKey): string | null {
        if (!this.deps.sourceFileStorage) {
            return null
        }
        const directoryUri = getChunkDirectoryUri({
            fileStorage: this.deps.sourceFileStorage,
            instanceScope: this.deps.instanceScope,
            version: key.version,
        })
        return directoryUri ? getChunkFileUri(directoryUri, key.chunkId) : null
    }

    private requireSourceFileStorage(): MobileContentScriptSourceFileStorage {
        if (!this.deps.sourceFileStorage) {
            throw new Error('Mobile sidebar chunk cache has no file storage')
        }
        return this.deps.sourceFileStorage
    }

    private async prepareMetadataForStorage(
        metadata: MobileContentScriptCacheMetadata | null | undefined,
    ): Promise<MobileContentScriptCacheMetadata | null | undefined> {
        if (!metadata) {
            return metadata
        }
        const prepared = await this.moveSourceToFile(metadata, {
            version: metadata.version,
            scriptUrl: metadata.scriptUrl,
        })
        if (!metadata.drawer) {
            return prepared
        }
        return {
            ...prepared,
            drawer: await this.moveSourceToFile(metadata.drawer, {
                version: `${metadata.version}-drawer`,
                scriptUrl: metadata.drawer.scriptUrl,
            }),
        }
    }

    /** Writes an inline source to its file and keeps only the file URI. */
    private async moveSourceToFile<
        Metadata extends MobileContentScriptSourceLocation,
    >(
        metadata: Metadata,
        fileKey: Pick<
            MobileContentScriptCacheMetadata,
            'version' | 'scriptUrl'
        >,
    ): Promise<Metadata> {
        if (!metadata.source || !this.deps.sourceFileStorage) {
            return metadata
        }

        const fileStorage = this.deps.sourceFileStorage
        const directoryUri = getCacheSourceDirectoryUri(
            fileStorage,
            this.deps.instanceScope,
        )
        const sourceFileUri = getCacheSourceFileUri({
            fileStorage,
            metadata: fileKey,
            instanceScope: this.deps.instanceScope,
        })
        if (!directoryUri || !sourceFileUri) {
            return metadata
        }

        try {
            await fileStorage.makeDirectoryAsync(directoryUri, {
                intermediates: true,
            })
            await fileStorage.writeAsStringAsync(sourceFileUri, metadata.source)
        } catch {
            return metadata
        }

        const metadataWithoutSource = { ...metadata }
        delete metadataWithoutSource.source
        return { ...metadataWithoutSource, sourceFileUri }
    }
}
