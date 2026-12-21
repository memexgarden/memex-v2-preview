import type {
    PdfContentEntity,
    PdfDocumentPage,
} from '@app/common/features/page-interactions/types'
import { mapPdfContentIdDeterministic } from '@app/common/features/page-interactions/id-policy'
import { extractPdfXmpMetadataFromBytes } from '@/features/pdf-metadata/logic/logic'
import { normalizePdfPublishedAt } from '@app/common/features/page-interactions/utils/normalize-pdf-published-at'
import type { PageInteractionsBackgroundRemoteInterface } from '@/features/page-interactions/background/types'
import type {
    ViewerDocumentResolution,
    ViewerBackendResolveParams,
} from '../../types'
import {
    buildContentViewerFileCacheKey,
    type CachedContentViewerFile,
    type ContentViewerFilesStorageInterface,
} from '../../storage'
import type { PdfSourceServiceInterface } from '../../services/pdf-source'

type PdfMetadataResult = {
    info: Record<string, string | undefined>
    metadata: {
        get(key: string): string | undefined
    }
}

type ExtractedPdfData = {
    title: string
    authors?: string[]
    keywords?: string
    publishedAt?: number
    pageCount: number
    fingerprint: string
    pages: PdfDocumentPage[]
    metadata: Record<string, unknown>
}

const PDF_CONTENT_FILE_TYPE = 'application/pdf'
const LOCAL_FILE_REQUIRED_ERROR = 'local-file-required'

export type PdfViewerDocument = {
    fingerprint: string
    pageCount: number
    getBytes(): Promise<Uint8Array>
    getMetadata(): Promise<PdfMetadataResult>
    destroy(): Promise<void>
}

export type PdfViewerPageInteractions = Pick<
    PageInteractionsBackgroundRemoteInterface,
    'getPdfDocumentData' | 'getPdfViewerSourceUrl'
>

export interface PdfViewerServices {
    pdfSource: PdfSourceServiceInterface
}

export type PdfViewerResolveParams = ViewerBackendResolveParams<
    PdfViewerPageInteractions,
    PdfViewerServices
>

export function isLocalFilePdfUrl(url: string): boolean {
    return url.startsWith('file://')
}

function uniqueCacheKeys(cacheKeys: string[]): string[] {
    return [...new Set(cacheKeys.filter((cacheKey) => cacheKey.length > 0))]
}

function getContentViewerFilesStorage(
    storage: PdfViewerResolveParams['storage'],
): ContentViewerFilesStorageInterface {
    if (!storage?.contentViewerFiles) {
        throw new Error('Content viewer file storage is unavailable')
    }

    return storage.contentViewerFiles
}

function buildPdfContentFileCacheKeys(params: {
    contentId?: string | null
    contentEntity?: PdfContentEntity | null
    sourceUrls: string[]
}): string[] {
    const contentEntityId = params.contentEntity?.id?.trim() ?? ''
    const contentId = params.contentId?.trim() ?? ''
    const fingerprint =
        params.contentEntity?.canonical_fingerprint?.trim() ??
        params.contentEntity?.external_id?.trim() ??
        ''
    const sourceUrls = params.sourceUrls
        .map((sourceUrl) => sourceUrl.trim())
        .filter((sourceUrl) => sourceUrl.length > 0)

    return uniqueCacheKeys([
        contentId
            ? buildContentViewerFileCacheKey({
                  contentType: 'pdf',
                  scope: 'content',
                  value: contentId,
              })
            : '',
        contentEntityId
            ? buildContentViewerFileCacheKey({
                  contentType: 'pdf',
                  scope: 'content',
                  value: contentEntityId,
              })
            : '',
        fingerprint
            ? buildContentViewerFileCacheKey({
                  contentType: 'pdf',
                  scope: 'fingerprint',
                  value: fingerprint,
              })
            : '',
        ...sourceUrls.map((sourceUrl) =>
            buildContentViewerFileCacheKey({
                contentType: 'pdf',
                scope: 'source-url',
                value: sourceUrl,
            }),
        ),
    ])
}

async function buildUnsavedPdfEntity(params: {
    sourceUrl: string
    extracted: ExtractedPdfData
}): Promise<PdfContentEntity> {
    const now = Date.now()
    const contentId = await mapPdfContentIdDeterministic({
        fingerprint: params.extracted.fingerprint,
    })
    return {
        id: contentId,
        type: 'pdf',
        title: params.extracted.title,
        url: params.sourceUrl,
        authors: params.extracted.authors,
        keywords: params.extracted.keywords,
        published_at: params.extracted.publishedAt,
        ...(params.extracted.pageCount > 0
            ? { page_count: params.extracted.pageCount }
            : {}),
        canonical_fingerprint: params.extracted.fingerprint || undefined,
        external_id: params.extracted.fingerprint || undefined,
        created_at: now,
        updated_at: now,
        unsaved: true,
    } as PdfContentEntity
}

function buildLocalPdfFileRequest(
    sourceUrl: string,
): ViewerDocumentResolution<PdfContentEntity, PdfViewerDocument> {
    const requestedLocalFileName = decodePdfSourceFileName(sourceUrl)

    return {
        status: 'requires-user-file',
        fileRequest: {
            accept: 'application/pdf,.pdf',
            buttonLabel: 'Choose PDF File',
            message: requestedLocalFileName
                ? `Choose "${requestedLocalFileName}" to load this local PDF.`
                : 'Choose the local PDF file to load it in the viewer.',
        },
    }
}

function normalizePdfAuthorList(author?: string): string[] {
    const normalizedAuthor = author?.trim()
    if (!normalizedAuthor) {
        return []
    }

    return normalizedAuthor
        .split(/\s*(?:,|;|\band\b)\s*/i)
        .map((item) => item.trim())
        .filter((item) => item.length > 0)
}

export function decodePdfSourceFileName(sourceUrl: string): string | undefined {
    const rawFileName = sourceUrl.split('/').pop()?.trim()
    if (!rawFileName) {
        return undefined
    }

    try {
        return decodeURIComponent(rawFileName)
    } catch {
        return rawFileName
    }
}

function normalizeComparablePdfTitle(value: string): string {
    return value
        .trim()
        .replace(/\.pdf$/i, '')
        .replace(/\s+/g, ' ')
        .toLowerCase()
}

function shouldHydrateLocalPdfEntityTitle(params: {
    entity: PdfContentEntity
    sourceUrl: string
}): boolean {
    if (!isLocalFilePdfUrl(params.sourceUrl)) {
        return false
    }

    const existingTitle = params.entity.title?.trim()
    if (!existingTitle) {
        return true
    }

    const sourceFileName = decodePdfSourceFileName(params.sourceUrl)
    if (!sourceFileName) {
        return false
    }

    return (
        normalizeComparablePdfTitle(existingTitle) ===
        normalizeComparablePdfTitle(sourceFileName)
    )
}

function applyPdfEntityTitle(
    entity: PdfContentEntity,
    nextTitle?: string,
): PdfContentEntity {
    const normalizedTitle = nextTitle?.trim()
    if (!normalizedTitle || normalizedTitle === entity.title?.trim()) {
        return entity
    }

    return {
        ...entity,
        title: normalizedTitle,
    }
}

function buildPdfFingerprint(bytes: Uint8Array): string {
    let hash = 2166136261
    for (const byte of bytes) {
        hash ^= byte
        hash = Math.imul(hash, 16777619)
    }
    return `pdfium-${bytes.byteLength.toString(16)}-${(hash >>> 0).toString(
        16,
    )}`
}

function buildPdfMetadataFromBytes(bytes: Uint8Array): PdfMetadataResult {
    const xmpMetadata = extractPdfXmpMetadataFromBytes(bytes)
    const info = xmpMetadata?.pdfFileMetadata ?? {}

    return {
        info,
        metadata: {
            get: (key: string) => {
                if (key === 'dc:title') {
                    return info.Title
                }
                return undefined
            },
        },
    }
}

function getViewerDocumentPageCount(document: PdfViewerDocument): number {
    return document.pageCount
}

function getViewerDocumentFingerprint(document: PdfViewerDocument): string {
    return document.fingerprint
}

async function readPdfContentFileBytes(params: {
    url: string
    localFile?: File | null
    cacheKeys: string[]
    storage: ContentViewerFilesStorageInterface
    pdfSourceService: PdfSourceServiceInterface
}): Promise<Uint8Array> {
    const cachedFile = await params.storage.getFile(params.cacheKeys)
    if (cachedFile) {
        return cachedFile.bytes
    }

    if (isLocalFilePdfUrl(params.url)) {
        if (!params.localFile) {
            throw new Error(LOCAL_FILE_REQUIRED_ERROR)
        }

        const bytes = new Uint8Array(await params.localFile.arrayBuffer())
        await cachePdfContentFileBytes({
            cacheKeys: params.cacheKeys,
            sourceUrl: params.url,
            bytes,
            storage: params.storage,
        })
        return bytes
    }

    const bytes = await params.pdfSourceService.fetchPdfSource(params.url)
    await cachePdfContentFileBytes({
        cacheKeys: params.cacheKeys,
        sourceUrl: params.url,
        bytes,
        storage: params.storage,
    })
    return bytes
}

async function cachePdfContentFileBytes(params: {
    cacheKeys: string[]
    sourceUrl: string
    bytes: Uint8Array
    storage: ContentViewerFilesStorageInterface
}): Promise<void> {
    const now = Date.now()
    const primaryCacheKey = params.cacheKeys[0]
    if (!primaryCacheKey) {
        return
    }

    await params.storage.saveFile({
        cacheKey: primaryCacheKey,
        sourceUrl: params.sourceUrl,
        contentType: PDF_CONTENT_FILE_TYPE,
        bytes: params.bytes,
        byteLength: params.bytes.byteLength,
        createdAt: now,
        lastAccessed: now,
    })
}

async function cachePdfContentFileMetadataTitle(params: {
    cacheKeys: string[]
    sourceUrl: string
    title?: string
    bytes?: Uint8Array
    storage: ContentViewerFilesStorageInterface
}): Promise<void> {
    const metadataTitle = params.title?.trim()
    const primaryCacheKey = params.cacheKeys[0]
    if (!metadataTitle || !primaryCacheKey) {
        return
    }

    const existingFile = await params.storage.getFile(params.cacheKeys)
    const bytes = existingFile?.bytes ?? params.bytes
    if (!bytes) {
        return
    }

    const now = Date.now()
    await params.storage.saveFile({
        cacheKey: existingFile?.cacheKey ?? primaryCacheKey,
        sourceUrl: existingFile?.sourceUrl ?? params.sourceUrl,
        contentType: existingFile?.contentType ?? PDF_CONTENT_FILE_TYPE,
        bytes,
        byteLength: existingFile?.byteLength ?? bytes.byteLength,
        metadataTitle,
        createdAt: existingFile?.createdAt ?? now,
        lastAccessed: now,
    })
}

function getCachedPdfFileMetadataTitle(
    cachedFile: CachedContentViewerFile | null | undefined,
): string | undefined {
    const title = cachedFile?.metadataTitle?.trim()
    return title?.length ? title : undefined
}

async function resolveLocalPdfEntityTitle(params: {
    entity: PdfContentEntity
    sourceUrl: string
    document: PdfViewerDocument
    cacheKeys: string[]
    storage: ContentViewerFilesStorageInterface
}): Promise<PdfContentEntity> {
    if (!shouldHydrateLocalPdfEntityTitle(params)) {
        return params.entity
    }

    const cachedFile = await params.storage.getFile(params.cacheKeys)
    const cachedTitle = getCachedPdfFileMetadataTitle(cachedFile)
    if (cachedTitle) {
        return applyPdfEntityTitle(params.entity, cachedTitle)
    }

    const extracted = await extractPdfMetadataFromViewerDocument(
        params.document,
        params.sourceUrl,
    )
    await cachePdfContentFileMetadataTitle({
        cacheKeys: params.cacheKeys,
        sourceUrl: params.sourceUrl,
        title: extracted.title,
        bytes: await params.document.getBytes(),
        storage: params.storage,
    })

    return applyPdfEntityTitle(params.entity, extracted.title)
}

async function loadPdfViewerDocument(params: {
    url: string
    localFile?: File | null
    cacheKeys: string[]
    storage: ContentViewerFilesStorageInterface
    pdfSourceService: PdfSourceServiceInterface
}): Promise<PdfViewerDocument> {
    const data = await readPdfContentFileBytes(params)
    const fingerprint = buildPdfFingerprint(data)
    let metadataPromise: Promise<PdfMetadataResult> | null = null

    return {
        fingerprint,
        pageCount: 0,
        getBytes: async () => data,
        getMetadata: () => {
            metadataPromise ??= Promise.resolve(
                buildPdfMetadataFromBytes(data),
            ).then(async (metadata) => {
                const metadataTitle =
                    metadata.info.Title?.trim() ??
                    metadata.metadata.get('dc:title')?.trim()
                if (metadataTitle) {
                    await cachePdfContentFileMetadataTitle({
                        cacheKeys: params.cacheKeys,
                        sourceUrl: params.url,
                        title: metadataTitle,
                        bytes: data,
                        storage: params.storage,
                    })
                }

                return metadata
            })
            return metadataPromise
        },
        destroy: async () => undefined,
    }
}

async function resolveSavedPdfSourceUrl(params: {
    contentId?: string | null
    contentEntity?: PdfContentEntity
    publicToken?: string
    sharedResourceId?: string
    bgModules: ViewerBackendResolveParams<PdfViewerPageInteractions>['bgModules']
}): Promise<string | null> {
    const sourceLookupContentId =
        params.contentId ?? params.contentEntity?.id?.trim()

    if (!sourceLookupContentId) {
        return null
    }

    try {
        const { sourceUrl } =
            await params.bgModules.pageInteractions.getPdfViewerSourceUrl({
                contentId: sourceLookupContentId,
                publicToken: params.publicToken,
                sharedResourceId: params.sharedResourceId,
            })
        const trimmedUrl = sourceUrl?.trim()
        if (!trimmedUrl) {
            return null
        }
        return trimmedUrl
    } catch {
        return null
    }
}

async function extractPdfMetadataFromViewerDocument(
    document: PdfViewerDocument,
    sourceUrl: string,
): Promise<ExtractedPdfData> {
    const metadata = await document.getMetadata().catch(() => null)
    return extractPdfMetadata({
        metadata,
        fingerprint: getViewerDocumentFingerprint(document),
        pageCount: getViewerDocumentPageCount(document),
        sourceUrl,
    })
}

function extractPdfMetadata(params: {
    metadata: PdfMetadataResult | null
    fingerprint: string
    pageCount: number
    sourceUrl: string
}): ExtractedPdfData {
    const { metadata, fingerprint, pageCount, sourceUrl } = params
    const pdfInfo = metadata?.info

    return {
        title:
            pdfInfo?.Title ||
            metadata?.metadata?.get?.('dc:title') ||
            sourceUrl.split('/').pop() ||
            'Untitled PDF',
        authors: normalizePdfAuthorList(pdfInfo?.Author),
        keywords: pdfInfo?.Keywords,
        publishedAt: normalizePdfPublishedAt(pdfInfo?.CreationDate),
        pageCount,
        fingerprint,
        pages: [],
        metadata: {
            pdf_file_metadata: pdfInfo ?? {},
        },
    }
}

export async function resolvePdfViewerDocument(
    params: PdfViewerResolveParams,
): Promise<ViewerDocumentResolution<PdfContentEntity, PdfViewerDocument>> {
    const contentViewerFilesStorage = getContentViewerFilesStorage(
        params.storage,
    )

    if (params.contentEntity?.type === 'pdf') {
        let sourceUrl = params.contentEntity.url?.trim()
        if (!sourceUrl) {
            throw new Error('Saved PDF is missing a source URL')
        }

        const originalSourceUrl = sourceUrl
        if (!params.localFile) {
            const storageSourceUrl = await resolveSavedPdfSourceUrl({
                contentId: params.contentId,
                contentEntity: params.contentEntity,
                publicToken: params.publicToken,
                sharedResourceId: params.sharedResourceId,
                bgModules: params.bgModules,
            })
            if (storageSourceUrl) {
                sourceUrl = storageSourceUrl
            }
        }
        const cacheKeys = buildPdfContentFileCacheKeys({
            contentId: params.contentId,
            contentEntity: params.contentEntity,
            sourceUrls: [sourceUrl, originalSourceUrl],
        })

        let pdfDocument: PdfViewerDocument
        try {
            pdfDocument = await loadPdfViewerDocument({
                url: sourceUrl,
                localFile: params.localFile,
                cacheKeys,
                storage: contentViewerFilesStorage,
                pdfSourceService: params.services.pdfSource,
            })
        } catch (error) {
            if (
                error instanceof Error &&
                error.message === LOCAL_FILE_REQUIRED_ERROR
            ) {
                return buildLocalPdfFileRequest(sourceUrl)
            }
            throw error
        }

        const entity = await resolveLocalPdfEntityTitle({
            entity: params.contentEntity,
            sourceUrl: originalSourceUrl,
            document: pdfDocument,
            cacheKeys,
            storage: contentViewerFilesStorage,
        })
        return {
            status: 'resolved',
            resolvedDocument: {
                entity,
                sourceUrl,
                document: pdfDocument,
            },
        }
    }

    if (params.contentId) {
        const { entity } =
            await params.bgModules.pageInteractions.getPdfDocumentData({
                contentId: params.contentId,
                publicToken: params.publicToken,
                sharedResourceId: params.sharedResourceId,
            })

        if (!entity || entity.type !== 'pdf') {
            throw new Error('Saved PDF could not be loaded')
        }

        let sourceUrl = entity.url?.trim()
        if (!sourceUrl) {
            throw new Error('Saved PDF is missing a source URL')
        }

        const originalSourceUrl = sourceUrl
        if (!params.localFile) {
            const storageSourceUrl = await resolveSavedPdfSourceUrl({
                contentId: params.contentId,
                contentEntity: entity,
                publicToken: params.publicToken,
                sharedResourceId: params.sharedResourceId,
                bgModules: params.bgModules,
            })
            if (storageSourceUrl) {
                sourceUrl = storageSourceUrl
            }
        }
        const cacheKeys = buildPdfContentFileCacheKeys({
            contentId: params.contentId,
            contentEntity: entity,
            sourceUrls: [sourceUrl, originalSourceUrl],
        })

        let pdfDocument: PdfViewerDocument
        try {
            pdfDocument = await loadPdfViewerDocument({
                url: sourceUrl,
                localFile: params.localFile,
                cacheKeys,
                storage: contentViewerFilesStorage,
                pdfSourceService: params.services.pdfSource,
            })
        } catch (error) {
            if (
                error instanceof Error &&
                error.message === LOCAL_FILE_REQUIRED_ERROR
            ) {
                return buildLocalPdfFileRequest(sourceUrl)
            }
            throw error
        }

        const resolvedEntity = await resolveLocalPdfEntityTitle({
            entity,
            sourceUrl: originalSourceUrl,
            document: pdfDocument,
            cacheKeys,
            storage: contentViewerFilesStorage,
        })
        return {
            status: 'resolved',
            resolvedDocument: {
                entity: resolvedEntity,
                sourceUrl,
                document: pdfDocument,
            },
        }
    }

    const sourceUrl = params.url?.trim()
    if (!sourceUrl) {
        throw new Error('PDF viewer requires either a contentId or a URL')
    }

    let pdfDocument: PdfViewerDocument
    try {
        pdfDocument = await loadPdfViewerDocument({
            url: sourceUrl,
            localFile: params.localFile,
            cacheKeys: buildPdfContentFileCacheKeys({
                sourceUrls: [sourceUrl],
            }),
            storage: contentViewerFilesStorage,
            pdfSourceService: params.services.pdfSource,
        })
    } catch (error) {
        if (
            error instanceof Error &&
            error.message === LOCAL_FILE_REQUIRED_ERROR
        ) {
            return buildLocalPdfFileRequest(sourceUrl)
        }
        throw error
    }
    try {
        const extracted = await extractPdfMetadataFromViewerDocument(
            pdfDocument,
            sourceUrl,
        )
        const entity = await buildUnsavedPdfEntity({
            sourceUrl,
            extracted,
        })

        return {
            status: 'resolved',
            resolvedDocument: {
                entity,
                sourceUrl,
                document: pdfDocument,
            },
        }
    } catch (error) {
        await pdfDocument.destroy()
        throw error
    }
}
