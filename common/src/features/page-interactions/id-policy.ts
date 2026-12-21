import { mapDeterministicContentUuid as uuidV5Sync } from '@app/common/utils/deterministic-content-uuid'
import { mapPdfImageSelectorContentIdDeterministicSync } from '@app/common/utils/pdf-image-identity'

export {
    buildPdfImageIdentity,
    mapPdfImageSelectorContentIdDeterministicSync,
} from '@app/common/utils/pdf-image-identity'

export const SHARED_CONTENT_TYPES = [
    'twitter',
    'twitterProfile',
    'substackPublication',
    'youtubeChannel',
    'youtube',
    'youtubeShorts',
    'instagram',
    'instagramProfile',
    'tiktok',
    'rumble',
    'rumbleChannel',
    'reddit',
    'subreddit',
    'facebook',
    'linkedin',
    'linkedinProfile',
    'linkedinCompany',
    'book',
    'audiobook',
] as const
export const DETERMINISTIC_USER_OWNED_CONTENT_TYPES = [
    'web',
    'substack',
] as const
export const DETERMINISTIC_USER_LIBRARY_ID_CONTENT_TYPES = [
    'twitter',
    'twitterProfile',
    'substackPublication',
    'youtubeChannel',
    'youtube',
    'youtubeShorts',
    'instagram',
    'instagramProfile',
    'tiktok',
    'rumble',
    'rumbleChannel',
    'reddit',
    'subreddit',
    'facebook',
    'linkedin',
    'linkedinProfile',
    'linkedinCompany',
    'pdf',
    'book',
    'audiobook',
] as const

const PDF_CONTENT_ID_PREFIX = 'pdf'
const PDF_TEMPORARY_UPLOAD_ID_PREFIX = 'pdf-upload'

const SHARED_CONTENT_TYPE_SET = new Set<string>(SHARED_CONTENT_TYPES)
const DETERMINISTIC_USER_OWNED_CONTENT_TYPE_SET = new Set<string>(
    DETERMINISTIC_USER_OWNED_CONTENT_TYPES,
)
const DETERMINISTIC_USER_LIBRARY_ID_CONTENT_TYPE_SET = new Set<string>(
    DETERMINISTIC_USER_LIBRARY_ID_CONTENT_TYPES,
)
const UUID_REGEX =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

export function isSharedContentType(type: string | undefined | null): boolean {
    return typeof type === 'string' && SHARED_CONTENT_TYPE_SET.has(type)
}

export function isUserOwnedContentType(
    type: string | undefined | null,
): boolean {
    return typeof type === 'string' && !SHARED_CONTENT_TYPE_SET.has(type)
}

export function isDeterministicUserOwnedContentType(
    type: string | undefined | null,
): boolean {
    return (
        typeof type === 'string' &&
        DETERMINISTIC_USER_OWNED_CONTENT_TYPE_SET.has(type)
    )
}

export function isUuidString(
    value: string | undefined | null,
): value is string {
    return typeof value === 'string' && UUID_REGEX.test(value)
}

async function uuidV5(name: string): Promise<string> {
    return uuidV5Sync(name)
}

export function normalizePdfFingerprint(fingerprint: string): string {
    const normalized = fingerprint.split(String.fromCharCode(0)).join('').trim()
    if (!normalized) {
        throw new Error('A PDF fingerprint is required')
    }
    return normalized
}

export function mapPdfContentIdDeterministicSync(params: {
    fingerprint: string
}): string {
    return uuidV5Sync(
        `${PDF_CONTENT_ID_PREFIX}:${normalizePdfFingerprint(params.fingerprint)}`,
    )
}

export async function mapPdfContentIdDeterministic(params: {
    fingerprint: string
}): Promise<string> {
    return mapPdfContentIdDeterministicSync(params)
}

export function mapPdfTemporaryUploadIdDeterministicSync(params: {
    userId: string
    sourceFileName: string
}): string {
    const userId = params.userId.trim()
    const sourceFileName = params.sourceFileName.trim()
    if (!userId) {
        throw new Error('userId is required for PDF upload ID mapping')
    }
    if (!sourceFileName) {
        throw new Error('sourceFileName is required for PDF upload ID mapping')
    }

    return uuidV5Sync(
        `${PDF_TEMPORARY_UPLOAD_ID_PREFIX}:${userId}:${sourceFileName}`,
    )
}

export async function mapPdfTemporaryUploadIdDeterministic(params: {
    userId: string
    sourceFileName: string
}): Promise<string> {
    return mapPdfTemporaryUploadIdDeterministicSync(params)
}

export async function mapPdfImageSelectorContentIdDeterministic(params: {
    pdfContentEntityId: string
    pageNumber: number
    imageIndex: number
}): Promise<string> {
    return mapPdfImageSelectorContentIdDeterministicSync(params)
}

export async function mapSharedContentIdDeterministic(params: {
    type: string
    externalId: string
}): Promise<string> {
    return mapSharedContentIdDeterministicSync(params)
}

export function mapSharedContentIdDeterministicSync(params: {
    type: string
    externalId: string
}): string {
    const { type, externalId } = params
    if (!isSharedContentType(type)) {
        throw new Error(
            `Cannot map shared content ID for non-shared type "${type}"`,
        )
    }
    if (!externalId) {
        throw new Error('externalId is required for shared content ID mapping')
    }
    if (type === 'youtubeChannel') {
        return uuidV5Sync(`youtubeChannel:${externalId}`)
    }
    if (type === 'twitterProfile') {
        return uuidV5Sync(`twitterProfile:${externalId}`)
    }
    if (type === 'instagram') {
        return uuidV5Sync(`instagram:${externalId}`)
    }
    if (type === 'linkedinProfile') {
        return uuidV5Sync(`linkedinProfile:${externalId}`)
    }
    if (type === 'linkedinCompany') {
        return uuidV5Sync(`linkedinCompany:${externalId}`)
    }
    if (type === 'instagramProfile') {
        return uuidV5Sync(`instagramProfile:${externalId}`)
    }
    if (type === 'rumble') {
        return uuidV5Sync(`rumble:${externalId}`)
    }
    if (type === 'rumbleChannel') {
        return uuidV5Sync(`rumbleChannel:${externalId}`)
    }
    if (type === 'substackPublication') {
        // Substack publication ids were created in this namespace; changing it
        // would give saved publications new ids.
        return uuidV5Sync(`rssFeed:${externalId}`)
    }
    if (type === 'book') {
        return uuidV5Sync(`book:${externalId}`)
    }
    if (type === 'audiobook') {
        return uuidV5Sync(`audiobook:${externalId}`)
    }
    return uuidV5Sync(`shared-content:${externalId}`)
}

export function mapPublicWebContentIdDeterministicSync(params: {
    externalId: string
}): string {
    const externalId = params.externalId?.trim()
    if (!externalId) {
        throw new Error(
            'externalId is required for public web content ID mapping',
        )
    }
    return uuidV5Sync(`web:${externalId}`)
}

export async function mapPublicWebContentIdDeterministic(params: {
    externalId: string
}): Promise<string> {
    return mapPublicWebContentIdDeterministicSync(params)
}

export async function mapUserOwnedContentIdDeterministic(params: {
    userId: string
    type: string
    externalId: string
}): Promise<string> {
    const { userId, type, externalId } = params
    if (!userId) {
        throw new Error('userId is required for user-owned content ID mapping')
    }
    if (!isDeterministicUserOwnedContentType(type)) {
        throw new Error(
            `Cannot map deterministic user-owned content ID for type "${type}"`,
        )
    }
    if (!externalId) {
        throw new Error(
            'externalId is required for deterministic user-owned content ID mapping',
        )
    }
    return uuidV5(`${userId}:${type}:${externalId}`)
}

export async function mapLegacyUserOwnedWebContentIdDeterministic(params: {
    userId: string
    externalId: string
}): Promise<string> {
    const { userId, externalId } = params
    if (!userId) {
        throw new Error(
            'userId is required for legacy user-owned web content ID mapping',
        )
    }
    if (!externalId) {
        throw new Error(
            'externalId is required for legacy user-owned web content ID mapping',
        )
    }
    return uuidV5(`${userId}:${uuidV5Sync(externalId)}`)
}

export async function mapExternalAnnotationContentIdDeterministic(params: {
    externalId: string
}): Promise<string> {
    const { externalId } = params
    if (!externalId) {
        throw new Error('externalId is required for annotation ID mapping')
    }
    return uuidV5(externalId)
}

export async function mapExternalSelectorContentIdDeterministic(params: {
    externalId: string
    index?: number
}): Promise<string> {
    const externalId = params.externalId?.trim()
    if (!externalId) {
        throw new Error('externalId is required for selector ID mapping')
    }
    const index = params.index ?? 0
    if (!Number.isInteger(index) || index < 0) {
        throw new Error(
            'index must be a non-negative integer for selector ID mapping',
        )
    }
    return uuidV5(`selector:${externalId}:${index}`)
}

export async function mapKindleAnnotationContentIdDeterministic(params: {
    externalId: string
}): Promise<string> {
    return mapExternalAnnotationContentIdDeterministic(params)
}

export type DeterministicSelectorIdentityInput = {
    externalId: string
    fieldKey: string
    text: string
    itemKey?: string
    index?: number
}

function normalizeDeterministicSelectorIdentityInput(
    params: DeterministicSelectorIdentityInput,
): DeterministicSelectorIdentityInput {
    const externalId = params.externalId?.trim()
    if (!externalId) {
        throw new Error(
            'externalId is required for deterministic selector ID mapping',
        )
    }
    const fieldKey = params.fieldKey?.trim()
    if (!fieldKey) {
        throw new Error(
            'fieldKey is required for deterministic selector ID mapping',
        )
    }
    const text = params.text?.trim()
    if (!text) {
        throw new Error(
            'text is required for deterministic selector ID mapping',
        )
    }

    const itemKey = params.itemKey?.trim()
    if (params.itemKey != null && !itemKey) {
        throw new Error(
            'itemKey cannot be blank for deterministic selector ID mapping',
        )
    }

    if (params.index != null) {
        if (!Number.isInteger(params.index) || params.index < 0) {
            throw new Error(
                'index must be a non-negative integer for deterministic selector ID mapping',
            )
        }
    }

    return {
        externalId,
        fieldKey,
        text,
        ...(itemKey ? { itemKey } : {}),
        ...(params.index != null ? { index: params.index } : {}),
    }
}

function buildDeterministicSelectorIdentityName(
    params: DeterministicSelectorIdentityInput,
): string {
    const normalized = normalizeDeterministicSelectorIdentityInput(params)
    const keyParts = [normalized.externalId, normalized.fieldKey]

    if (normalized.itemKey) {
        keyParts.push(normalized.itemKey)
    }
    if (normalized.index != null) {
        keyParts.push(String(normalized.index))
    }

    keyParts.push(normalized.text)

    return keyParts.join(':')
}

export async function mapSharedSegmentContentIdDeterministic(
    params: DeterministicSelectorIdentityInput,
): Promise<string> {
    return mapCanonicalChunkSelectorContentIdDeterministic(params)
}

export async function mapSelectorLibraryIdDeterministic(params: {
    userId: string
    sharedContentId: string
}): Promise<string> {
    const { userId, sharedContentId } = params
    if (!userId) {
        throw new Error('userId is required for selector library ID mapping')
    }
    if (!sharedContentId) {
        throw new Error(
            'sharedContentId is required for selector library ID mapping',
        )
    }
    return mapUserLibraryIdDeterministic({
        userId,
        contentId: sharedContentId,
    })
}

export async function mapAutoGeneratedSelectorContentIdDeterministic(params: {
    externalId: string
    fieldKey: string
    text: string
    itemKey?: string
    index?: number
}): Promise<string> {
    return mapCanonicalChunkSelectorContentIdDeterministic(params)
}

export async function mapAnnotationTextChunkSelectorContentIdDeterministic(params: {
    annotationContentId: string
    text: string
    index: number
}): Promise<string> {
    const annotationContentId = params.annotationContentId?.trim()
    if (!annotationContentId) {
        throw new Error(
            'annotationContentId is required for annotation text chunk selector ID mapping',
        )
    }

    return mapCanonicalChunkSelectorContentIdDeterministic({
        externalId: annotationContentId,
        fieldKey: 'text',
        index: params.index,
        text: params.text,
    })
}

export async function mapCanonicalChunkSelectorContentIdDeterministic(params: {
    externalId: string
    fieldKey: string
    text: string
    itemKey?: string
    index?: number
}): Promise<string> {
    return uuidV5(buildDeterministicSelectorIdentityName(params))
}

export async function mapCanonicalFieldSelectorContentIdDeterministic(params: {
    externalId: string
    fieldKey: string
}): Promise<string> {
    const externalId = params.externalId?.trim()
    if (!externalId) {
        throw new Error(
            'externalId is required for deterministic field selector ID mapping',
        )
    }

    const fieldKey = params.fieldKey?.trim()
    if (!fieldKey) {
        throw new Error(
            'fieldKey is required for deterministic field selector ID mapping',
        )
    }

    return uuidV5(`${externalId}:${fieldKey}`)
}

export async function mapCanonicalChunkAnchorContentIdDeterministic(params: {
    externalId: string
    fieldKey: string
    itemKey?: string
    index: number
}): Promise<string> {
    const externalId = params.externalId?.trim()
    if (!externalId) {
        throw new Error(
            'externalId is required for deterministic chunk anchor ID mapping',
        )
    }

    const fieldKey = params.fieldKey?.trim()
    if (!fieldKey) {
        throw new Error(
            'fieldKey is required for deterministic chunk anchor ID mapping',
        )
    }

    const itemKey = params.itemKey?.trim()
    if (params.itemKey != null && !itemKey) {
        throw new Error(
            'itemKey cannot be blank for deterministic chunk anchor ID mapping',
        )
    }

    if (!Number.isInteger(params.index) || params.index < 0) {
        throw new Error(
            'index must be a non-negative integer for deterministic chunk anchor ID mapping',
        )
    }

    return uuidV5(
        [
            'canonical-chunk-anchor',
            externalId,
            fieldKey,
            itemKey ?? '',
            params.index,
        ].join(':'),
    )
}

export async function mapContentSearchChunkIdDeterministic(params: {
    contentEntityId: string
    strategyKey: string
    strategyVersion: number
    chunkKind: string
    ordinal: number
}): Promise<string> {
    const contentEntityId = params.contentEntityId?.trim()
    if (!contentEntityId) {
        throw new Error(
            'contentEntityId is required for deterministic search chunk ID mapping',
        )
    }

    const strategyKey = params.strategyKey?.trim()
    if (!strategyKey) {
        throw new Error(
            'strategyKey is required for deterministic search chunk ID mapping',
        )
    }

    if (
        !Number.isInteger(params.strategyVersion) ||
        params.strategyVersion < 1
    ) {
        throw new Error(
            'strategyVersion must be a positive integer for deterministic search chunk ID mapping',
        )
    }

    const chunkKind = params.chunkKind?.trim()
    if (!chunkKind) {
        throw new Error(
            'chunkKind is required for deterministic search chunk ID mapping',
        )
    }

    if (!Number.isInteger(params.ordinal) || params.ordinal < 0) {
        throw new Error(
            'ordinal must be a non-negative integer for deterministic search chunk ID mapping',
        )
    }

    return uuidV5(
        [
            'content-search-chunk',
            contentEntityId,
            strategyKey,
            params.strategyVersion,
            chunkKind,
            params.ordinal,
        ].join(':'),
    )
}

export async function mapChatThreadMessageSearchChunkIdDeterministic(params: {
    contentEntityId: string
    strategyKey: string
    strategyVersion: number
    messageSequence: number | string
    partIndex: number
}): Promise<string> {
    const contentEntityId = params.contentEntityId?.trim()
    if (!contentEntityId) {
        throw new Error(
            'contentEntityId is required for deterministic chat message search chunk ID mapping',
        )
    }

    const strategyKey = params.strategyKey?.trim()
    if (!strategyKey) {
        throw new Error(
            'strategyKey is required for deterministic chat message search chunk ID mapping',
        )
    }

    if (
        !Number.isInteger(params.strategyVersion) ||
        params.strategyVersion < 1
    ) {
        throw new Error(
            'strategyVersion must be a positive integer for deterministic chat message search chunk ID mapping',
        )
    }

    const normalizedSequence = String(params.messageSequence).trim()
    if (!/^\d+$/.test(normalizedSequence)) {
        throw new Error(
            'messageSequence must be a non-negative integer for deterministic chat message search chunk ID mapping',
        )
    }

    if (!Number.isInteger(params.partIndex) || params.partIndex < 0) {
        throw new Error(
            'partIndex must be a non-negative integer for deterministic chat message search chunk ID mapping',
        )
    }

    return uuidV5(
        [
            'content-search-chunk',
            contentEntityId,
            strategyKey,
            params.strategyVersion,
            'chat_message',
            normalizedSequence,
            params.partIndex,
        ].join(':'),
    )
}

function normalizeUserSelectorExternalId(externalId: string): string {
    const normalizedExternalId = externalId?.trim()
    if (!normalizedExternalId) {
        throw new Error('externalId is required for selector ID mapping')
    }
    return normalizedExternalId
}

function normalizeOptionalSelectorText(value: string | undefined): string {
    return value?.trim() ?? ''
}

function normalizeRequiredSelectorText(
    value: string,
    fieldName: string,
): string {
    const normalizedValue = normalizeOptionalSelectorText(value)
    if (!normalizedValue) {
        throw new Error(`${fieldName} is required for selector ID mapping`)
    }
    return normalizedValue
}

function normalizeTimedSelectorKey(
    value: number | undefined,
    fieldName: string,
): string {
    if (value == null || !Number.isFinite(value)) {
        throw new Error(`${fieldName} is required for selector ID mapping`)
    }

    return String(Math.round(value * 1000))
}

export async function mapUserTextSelectorContentIdDeterministic(params: {
    externalId: string
    quote: string
    prefix?: string
    suffix?: string
    pageNumber?: number
    start?: number
    end?: number
}): Promise<string> {
    const externalId = normalizeUserSelectorExternalId(params.externalId)
    const quote = normalizeRequiredSelectorText(params.quote, 'quote')
    const prefix = normalizeOptionalSelectorText(params.prefix)
    const suffix = normalizeOptionalSelectorText(params.suffix)

    const keyParts = ['global-text-selector', externalId, quote]

    if (prefix) {
        keyParts.push(`prefix:${prefix}`)
    }
    if (suffix) {
        keyParts.push(`suffix:${suffix}`)
    }
    if (params.pageNumber != null) {
        keyParts.push(`page:${params.pageNumber}`)
    }
    if (params.start != null) {
        keyParts.push(`start:${params.start}`)
    }
    if (params.end != null) {
        keyParts.push(`end:${params.end}`)
    }

    return uuidV5(keyParts.join(':'))
}

export async function mapUserTimedSelectorContentIdDeterministic(params: {
    externalId: string
    selectorType: 'media_range' | 'video_screenshot'
    startTime: number
    endTime?: number
}): Promise<string> {
    const externalId = normalizeUserSelectorExternalId(params.externalId)
    const startTime = normalizeTimedSelectorKey(params.startTime, 'startTime')
    const endTime =
        params.endTime != null
            ? normalizeTimedSelectorKey(params.endTime, 'endTime')
            : null

    const keyParts = [
        'global-timed-selector',
        params.selectorType,
        externalId,
        startTime,
    ]

    if (endTime != null) {
        keyParts.push(endTime)
    }

    return uuidV5(keyParts.join(':'))
}

export async function mapLegacyReferenceSelectorContentIdDeterministic(params: {
    userId: string
    externalId: string
    selectorType:
        | 'text-selector'
        | 'youtube-range-selector'
        | 'youtube-screenshot'
    createdAtTimestamp: string | number
    text: string
    startAtSecond?: number
}): Promise<string> {
    const userId = params.userId?.trim()
    if (!userId) {
        throw new Error(
            'userId is required for legacy reference selector ID mapping',
        )
    }

    const externalId = params.externalId?.trim()
    if (!externalId) {
        throw new Error(
            'externalId is required for legacy reference selector ID mapping',
        )
    }

    const createdAtTimestamp =
        typeof params.createdAtTimestamp === 'number'
            ? String(params.createdAtTimestamp)
            : params.createdAtTimestamp?.trim()
    if (!createdAtTimestamp) {
        throw new Error(
            'createdAtTimestamp is required for legacy reference selector ID mapping',
        )
    }

    const text = params.text?.trim()
    if (!text) {
        throw new Error(
            'text is required for legacy reference selector ID mapping',
        )
    }

    if (params.selectorType === 'text-selector') {
        return uuidV5(`${userId}:${externalId}:${createdAtTimestamp}:${text}`)
    }

    if (
        !Number.isFinite(params.startAtSecond) ||
        params.startAtSecond == null
    ) {
        throw new Error(
            `startAtSecond is required for ${params.selectorType} selector ID mapping`,
        )
    }

    const baseName = [
        userId,
        externalId,
        String(params.startAtSecond),
        createdAtTimestamp,
        text,
    ].join(':')

    return uuidV5(
        params.selectorType === 'youtube-screenshot'
            ? `${baseName}:screenshot`
            : baseName,
    )
}

export async function mapUserLibraryIdDeterministic(params: {
    userId: string
    contentId: string
}): Promise<string> {
    return mapUserLibraryIdDeterministicSync(params)
}

export function mapUserLibraryIdDeterministicSync(params: {
    userId: string
    contentId: string
}): string {
    const { userId, contentId } = params
    if (!userId) {
        throw new Error('userId is required for user library ID mapping')
    }
    if (!contentId) {
        throw new Error('contentId is required for user library ID mapping')
    }
    return uuidV5Sync(`${userId}:${contentId}`)
}

export function resolveFallbackUserLibraryIdForContentEntity(params: {
    contentType: string | undefined | null
    contentId: string
    userId?: string | null
}): string | undefined {
    const contentId = params.contentId?.trim()
    if (!contentId) {
        throw new Error(
            'contentId is required for fallback user library ID resolution',
        )
    }

    // Keep this aligned with the client-visible library ID rules.
    // The listed types, including PDF, use a deterministic user-library ID
    // when a user ID is available. Other types use the canonical content ID.
    if (
        typeof params.contentType === 'string' &&
        DETERMINISTIC_USER_LIBRARY_ID_CONTENT_TYPE_SET.has(params.contentType)
    ) {
        const userId = params.userId?.trim()
        if (!userId) {
            return undefined
        }
        return mapUserLibraryIdDeterministicSync({
            userId,
            contentId,
        })
    }

    return contentId
}

export async function mapImageContentIdDeterministic(params: {
    bytesBase64: string
}): Promise<string> {
    const bytesBase64 = params.bytesBase64?.trim()
    if (!bytesBase64) {
        throw new Error(
            'bytesBase64 is required for deterministic image content ID mapping',
        )
    }

    return uuidV5(`image:${bytesBase64}`)
}

export async function mapFacebookMediaAssetIdDeterministic(params: {
    postId: string
    type: 'image' | 'video'
    index: number
}): Promise<string> {
    const postId = params.postId?.trim()
    if (!postId) {
        throw new Error(
            'postId is required for Facebook media asset ID mapping',
        )
    }
    if (!Number.isInteger(params.index) || params.index < 0) {
        throw new Error('index must be a non-negative integer')
    }

    const kind = params.type === 'image' ? 'images' : 'video'
    return uuidV5(`${postId}:${kind}:${params.index}`)
}

export async function mapInstagramMediaAssetIdDeterministic(params: {
    shortcode: string
    type: 'image' | 'video'
    index: number
}): Promise<string> {
    const shortcode = params.shortcode?.trim()
    if (!shortcode) {
        throw new Error(
            'shortcode is required for Instagram media asset ID mapping',
        )
    }
    if (!Number.isInteger(params.index) || params.index < 0) {
        throw new Error('index must be a non-negative integer')
    }

    const kind = params.type === 'image' ? 'images' : 'video'
    return uuidV5(`instagram:${shortcode}:${kind}:${params.index}`)
}

export async function mapRedditMediaAssetIdDeterministic(params: {
    contentEntityId: string
    type: 'image' | 'video' | 'video-thumbnail'
    index: number
}): Promise<string> {
    const contentEntityId = params.contentEntityId?.trim()
    if (!contentEntityId) {
        throw new Error(
            'contentEntityId is required for Reddit media asset ID mapping',
        )
    }
    if (!Number.isInteger(params.index) || params.index < 0) {
        throw new Error('index must be a non-negative integer')
    }

    return uuidV5(`reddit:${contentEntityId}:${params.type}:${params.index}`)
}

export async function mapLinkedInMediaAssetIdDeterministic(params: {
    contentEntityId: string
    type: 'image' | 'video' | 'video-thumbnail'
    index: number
}): Promise<string> {
    const contentEntityId = params.contentEntityId?.trim()
    if (!contentEntityId) {
        throw new Error(
            'contentEntityId is required for LinkedIn media asset ID mapping',
        )
    }
    if (!Number.isInteger(params.index) || params.index < 0) {
        throw new Error('index must be a non-negative integer')
    }

    return uuidV5(`linkedin:${contentEntityId}:${params.type}:${params.index}`)
}

export function mapYoutubeMediaAssetIdDeterministicSync(params: {
    externalId: string
    mediaIndex: number
}): string {
    const externalId = params.externalId?.trim()
    if (!externalId) {
        throw new Error(
            'externalId is required for YouTube media asset ID mapping',
        )
    }
    if (!Number.isInteger(params.mediaIndex) || params.mediaIndex < 0) {
        throw new Error('mediaIndex must be a non-negative integer')
    }

    return uuidV5Sync(`${externalId}:media:${params.mediaIndex}`)
}

export async function mapYoutubeMediaAssetIdDeterministic(params: {
    externalId: string
    mediaIndex: number
}): Promise<string> {
    return mapYoutubeMediaAssetIdDeterministicSync(params)
}
