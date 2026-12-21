import { extractTwitterImageAnalysisDescriptions } from '@app/common/features/twitter/utils/image-analysis'
import { extractHtmlText } from '../../../utils/extract-html-text'
import {
    extractTwitterProfileFtsText,
    extractTwitterProfileImageDescriptions,
} from '../../search/extractors/types/twitter-profile'
import type { BackendStorageModules } from '../../../storage/types'
import type {
    AutoTagContentContext,
    AutoTaggingContentEntityRow,
    AutoTaggingStorage,
} from '../storage'

const REFERENCE_JSON_KEYS = new Set([
    'contententityids',
    'content_entity_ids',
    'memexreferences',
    'memex-references',
    'referencecontentids',
    'reference_content_ids',
    'relatedcontentids',
    'related_content_ids',
])

function dedupeNonEmptyTexts(texts: string[]): string[] {
    const seen = new Set<string>()
    const result: string[] = []
    for (const text of texts) {
        const trimmed = text.trim()
        if (trimmed.length === 0 || seen.has(trimmed)) {
            continue
        }
        seen.add(trimmed)
        result.push(trimmed)
    }
    return result
}

function collectScalarStrings(value: unknown, output: string[]): void {
    if (typeof value === 'string') {
        output.push(value)
        return
    }
    if (Array.isArray(value)) {
        for (const item of value) {
            collectScalarStrings(item, output)
        }
        return
    }
    if (!value || typeof value !== 'object') {
        return
    }
    for (const item of Object.values(value as Record<string, unknown>)) {
        collectScalarStrings(item, output)
    }
}

function collectMediaTranscriptTexts(
    metadata: Record<string, unknown>,
): string[] {
    const media = metadata.media
    if (!Array.isArray(media)) {
        return []
    }

    const texts: string[] = []
    for (const entry of media) {
        if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
            continue
        }
        const record = entry as Record<string, unknown>
        collectScalarStrings(record.transcript, texts)
        collectScalarStrings(record.transcripts, texts)
    }
    return dedupeNonEmptyTexts(texts)
}

function normalizeReferenceKey(key: string): string {
    return key.toLowerCase().replace(/[^a-z0-9_-]/g, '')
}

function isUuidLike(value: string): boolean {
    return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
        value,
    )
}

function collectAnnotationReferenceIds(
    value: unknown,
    output: string[],
    inReferenceBranch = false,
): void {
    if (typeof value === 'string') {
        if (inReferenceBranch && isUuidLike(value)) {
            output.push(value.toLowerCase())
        }
        return
    }
    if (Array.isArray(value)) {
        for (const item of value) {
            collectAnnotationReferenceIds(item, output, inReferenceBranch)
        }
        return
    }
    if (!value || typeof value !== 'object') {
        return
    }
    const record = value as Record<string, unknown>
    const type = record.type
    const isReferenceNode =
        typeof type === 'string' &&
        normalizeReferenceKey(type).includes('reference')

    for (const [key, item] of Object.entries(record)) {
        const normalizedKey = normalizeReferenceKey(key)
        collectAnnotationReferenceIds(
            item,
            output,
            inReferenceBranch ||
                isReferenceNode ||
                REFERENCE_JSON_KEYS.has(normalizedKey),
        )
    }
}

// Context text extraction reads the stored page HTML, legacy full text and
// media transcripts at runtime.
async function hydrateContextBodies(params: {
    contentBodies: BackendStorageModules['contentBodies']
    entity: AutoTaggingContentEntityRow
}): Promise<AutoTaggingContentEntityRow> {
    return {
        ...params.entity,
        metadata: await params.contentBodies.hydrateBodies(
            params.entity.metadata,
            { html: true, transcripts: true },
        ),
    }
}

// Body references are storage paths, not content: the full-match text must
// not match them.
function withoutContentBodyRefs(
    metadata: Record<string, unknown>,
): Record<string, unknown> {
    const { html_ref: _html, full_text_ref: _fullText, ...rest } = metadata
    if (!Array.isArray(rest.media)) {
        return rest
    }
    return {
        ...rest,
        media: rest.media.map((entry: unknown) => {
            if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
                return entry
            }
            const { transcript_ref: _transcript, ...mediaRest } =
                entry as Record<string, unknown>
            return mediaRest
        }),
    }
}

async function getReadyContextTexts(params: {
    storage: AutoTaggingStorage
    entity: AutoTaggingContentEntityRow
}): Promise<string[]> {
    const mediaTexts = [
        ...extractTwitterImageAnalysisDescriptions(
            params.entity.metadata.media,
        ),
        ...collectMediaTranscriptTexts(params.entity.metadata),
    ]
    const texts: string[] = []

    if (params.entity.type === 'web' || params.entity.type === 'substack') {
        if (typeof params.entity.metadata.html === 'string') {
            const htmlText = await extractHtmlText(params.entity.metadata.html)
            if (htmlText.trim()) {
                return [htmlText, ...mediaTexts]
            }
        }
        const fullText = params.entity.metadata.full_text
        if (typeof fullText === 'string' && fullText.trim()) {
            return [fullText, ...mediaTexts]
        }
        const description = params.entity.metadata.description
        return typeof description === 'string'
            ? [description, ...mediaTexts]
            : mediaTexts
    }

    if (params.entity.type === 'twitterProfile') {
        collectScalarStrings(params.entity.metadata.description, texts)
        return [
            extractTwitterProfileFtsText(params.entity.metadata),
            ...texts,
            ...extractTwitterProfileImageDescriptions(
                params.entity.metadata,
            ).map((entry) => entry.text),
        ]
    }

    if (params.entity.type === 'pdf') {
        return params.storage.listPdfPageTexts(params.entity.id)
    }

    if (params.entity.type === 'annotation') {
        collectScalarStrings(params.entity.metadata.text, texts)
        collectScalarStrings(params.entity.metadata.content, texts)
        return [...texts, ...mediaTexts]
    }

    for (const key of [
        'text',
        'content',
        'body',
        'description',
        'caption',
        'full_text',
        'article_body',
        'abstract',
    ]) {
        collectScalarStrings(params.entity.metadata[key], texts)
    }
    return [...texts, ...mediaTexts]
}

async function getAnnotationReferenceContextTexts(params: {
    storage: AutoTaggingStorage
    contentBodies: BackendStorageModules['contentBodies']
    userId: string
    entity: AutoTaggingContentEntityRow
}): Promise<string[]> {
    const metadataReferenceIds: string[] = []
    collectAnnotationReferenceIds(params.entity.metadata, metadataReferenceIds)
    const relationshipReferenceIds =
        await params.storage.listAnnotationReferenceTargetIds(params.entity.id)
    const initialReferenceIds = [
        ...new Set(
            [...metadataReferenceIds, ...relationshipReferenceIds].filter(
                (id) => id.length > 0 && id !== params.entity.id,
            ),
        ),
    ]
    if (initialReferenceIds.length === 0) {
        return []
    }

    const readableInitialIds = new Set(
        await params.storage.listReadableContentEntityIds({
            userId: params.userId,
            contentEntityIds: initialReferenceIds,
        }),
    )
    const directReferenceIds = initialReferenceIds.filter((id) =>
        readableInitialIds.has(id),
    )
    const selectorIds = await params.storage.listSelectorIds(directReferenceIds)
    const selectorTargetIds =
        await params.storage.listRelationshipTargetIds(selectorIds)
    const readableSelectorTargetIds = new Set(
        await params.storage.listReadableContentEntityIds({
            userId: params.userId,
            contentEntityIds: selectorTargetIds,
        }),
    )
    const referencedContentIds = [
        ...new Set([
            ...directReferenceIds,
            ...selectorTargetIds.filter((id) =>
                readableSelectorTargetIds.has(id),
            ),
        ]),
    ]
    const [entityRows, chunkRows] = await Promise.all([
        params.storage.listContentEntityRows(referencedContentIds),
        params.storage.listIndexedChunkRows(referencedContentIds),
    ])
    const entitiesById = new Map(entityRows.map((row) => [row.id, row]))
    const chunkTextsByContentId = new Map<string, string[]>()
    for (const row of chunkRows) {
        const existing = chunkTextsByContentId.get(row.contentEntityId) ?? []
        existing.push(row.text)
        chunkTextsByContentId.set(row.contentEntityId, existing)
    }

    const texts: string[] = []
    for (const contentEntityId of referencedContentIds) {
        const entity = entitiesById.get(contentEntityId)
        if (!entity) {
            continue
        }
        collectScalarStrings(entity.metadata.title, texts)
        texts.push(
            ...(await getReadyContextTexts({
                storage: params.storage,
                entity: await hydrateContextBodies({
                    contentBodies: params.contentBodies,
                    entity,
                }),
            })),
            ...(chunkTextsByContentId.get(contentEntityId) ?? []),
        )
    }
    return dedupeNonEmptyTexts(texts)
}

const KEYWORD_MATCH_METADATA_KEYS = [
    'title',
    'subtitle',
    'description',
    'abstract',
    'headline',
    'og_description',
    'about',
    'slogan',
    'name',
    'source_title',
]

export function pickMetadataText(
    metadata: Record<string, unknown>,
    keys: string[],
): string[] {
    return keys
        .map((key) => metadata[key])
        .flatMap((value) => {
            const texts: string[] = []
            collectScalarStrings(value, texts)
            return texts
        })
        .map((text) => text.trim())
        .filter((text) => text.length > 0)
}

export function buildFullMatchText(context: AutoTagContentContext): string {
    const metadataTexts = pickMetadataText(
        context.metadata,
        KEYWORD_MATCH_METADATA_KEYS,
    )
    return dedupeNonEmptyTexts([
        ...metadataTexts,
        ...context.summaryTexts,
        ...context.chunkTexts,
    ])
        .join('\n\n')
        .toLowerCase()
}

export async function getAutoTagContentContext(params: {
    storage: AutoTaggingStorage
    contentBodies: BackendStorageModules['contentBodies']
    userId: string
    contentEntityId: string
}): Promise<AutoTagContentContext | null> {
    const storedEntity = await params.storage.getContentEntityRow(
        params.contentEntityId,
    )
    if (!storedEntity) {
        return null
    }
    const entity = await hydrateContextBodies({
        contentBodies: params.contentBodies,
        entity: storedEntity,
    })

    const readyContextTexts = await getReadyContextTexts({
        storage: params.storage,
        entity,
    })
    const annotationReferenceTexts =
        entity.type === 'annotation'
            ? await getAnnotationReferenceContextTexts({
                  storage: params.storage,
                  contentBodies: params.contentBodies,
                  userId: params.userId,
                  entity,
              })
            : []
    const contextTexts = dedupeNonEmptyTexts([
        ...readyContextTexts,
        ...annotationReferenceTexts,
    ])
    const indexedChunkTexts =
        contextTexts.length === 0
            ? (
                  await params.storage.listIndexedChunkRows([
                      params.contentEntityId,
                  ])
              ).map((row) => row.text)
            : []
    const summaryTexts: string[] = []
    for (const key of ['summary', 'summary_data']) {
        collectScalarStrings(entity.metadata[key], summaryTexts)
    }

    return {
        contentEntityId: entity.id,
        contentType: entity.type,
        metadata: withoutContentBodyRefs(entity.metadata),
        summaryTexts: dedupeNonEmptyTexts(summaryTexts),
        chunkTexts: dedupeNonEmptyTexts([
            ...contextTexts,
            ...indexedChunkTexts,
        ]),
    }
}
