import { isTranscriptBodyRef } from '@app/common/features/content-bodies/utils'
import type {
    ImageMediaEntry,
    TweetContentEntity,
    VideoMediaEntry,
} from '@app/common/features/page-interactions/types'
import { normalizeTwitterMediaEntries } from '@app/common/features/twitter/utils/media'
import {
    isTwitterDirectVideoHlsPlaylistUrl,
    normalizeStoredTwitterTranscriptSourceUrl,
} from './transcript-source-urls'

type LegacyTwitterMetadata = {
    media?: unknown
    images?: unknown
    videos?: unknown
    image_analysis?: unknown
}

type LegacyTwitterVideoRecord = {
    original_url?: unknown
    transcript_url?: unknown
    preview_url?: unknown
    variants?: unknown
}

type MediaAssetKind = 'image' | 'thumbnail'

export type TwitterMediaBackfillPlan = {
    media: TweetContentEntity['media']
    transcriptSourceUrlsByVideoKey: Record<string, string>
    counts: {
        images: number
        videos: number
        thumbnails: number
    }
}

const TWITTER_MEDIA_ASSET_NAMESPACE = 'f0bb596b-83ed-4f57-8205-4d55d6d3ad29'

export function isNonEmptyString(value: unknown): value is string {
    return typeof value === 'string' && value.trim().length > 0
}

export function hasTranscript(video: VideoMediaEntry): boolean {
    return (
        Object.keys(video.transcript ?? {}).length > 0 ||
        isTranscriptBodyRef(video.transcript_ref)
    )
}

function normalizeLegacyTwitterMetadata(value: unknown): LegacyTwitterMetadata {
    return value && typeof value === 'object' && !Array.isArray(value)
        ? (value as LegacyTwitterMetadata)
        : {}
}

function normalizeLegacyTwitterVideoRecord(
    value: unknown,
): LegacyTwitterVideoRecord | null {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        return null
    }

    return value as LegacyTwitterVideoRecord
}

function getLegacyTwitterVideoRecords(
    metadata: unknown,
): LegacyTwitterVideoRecord[] {
    const normalized = normalizeLegacyTwitterMetadata(metadata)
    if (!Array.isArray(normalized.videos)) {
        return []
    }

    return normalized.videos
        .map((entry) => normalizeLegacyTwitterVideoRecord(entry))
        .filter((entry): entry is LegacyTwitterVideoRecord => entry != null)
}

function getLegacyTwitterMp4Variants(
    record: LegacyTwitterVideoRecord,
): Array<{ url: string; bitrate?: number }> {
    if (!Array.isArray(record.variants)) {
        return []
    }

    return record.variants
        .map((variant) => {
            if (
                !variant ||
                typeof variant !== 'object' ||
                Array.isArray(variant)
            ) {
                return null
            }

            const item = variant as Record<string, unknown>
            if (
                !isNonEmptyString(item.url) ||
                !isNonEmptyString(item.content_type) ||
                item.content_type.trim() !== 'video/mp4'
            ) {
                return null
            }

            return {
                url: item.url.trim(),
                ...(typeof item.bitrate === 'number' &&
                Number.isFinite(item.bitrate)
                    ? { bitrate: item.bitrate }
                    : {}),
            }
        })
        .filter(
            (variant): variant is { url: string; bitrate?: number } =>
                variant != null,
        )
        .sort((a, b) => (a.bitrate ?? 0) - (b.bitrate ?? 0))
}

function getLegacyTwitterHlsVariantUrl(
    record: LegacyTwitterVideoRecord,
): string | undefined {
    if (!Array.isArray(record.variants)) {
        return undefined
    }

    const hlsVariant = record.variants.find((variant) => {
        if (!variant || typeof variant !== 'object' || Array.isArray(variant)) {
            return false
        }

        const item = variant as Record<string, unknown>
        return (
            isNonEmptyString(item.url) &&
            isNonEmptyString(item.content_type) &&
            item.content_type.trim() === 'application/x-mpegURL'
        )
    }) as Record<string, unknown> | undefined

    return isNonEmptyString(hlsVariant?.url) ? hlsVariant.url.trim() : undefined
}

const MAX_TWITTER_TRANSCRIPT_SOURCE_BITRATE = 900_000

function getPreferredTwitterTranscriptSourceUrl(params: {
    hlsVariantUrl?: string
    mp4Variants: Array<{ url: string; bitrate?: number }>
}): string | undefined {
    if (params.hlsVariantUrl) {
        return params.hlsVariantUrl
    }

    const { mp4Variants } = params
    return (
        mp4Variants
            .toReversed()
            .find(
                (variant) =>
                    typeof variant.bitrate === 'number' &&
                    variant.bitrate <= MAX_TWITTER_TRANSCRIPT_SOURCE_BITRATE,
            )?.url ?? mp4Variants[0]?.url
    )
}

function getLegacyTranscriptSourceUrl(
    record: LegacyTwitterVideoRecord | undefined,
): string | undefined {
    if (!record) {
        return undefined
    }

    if (
        isNonEmptyString(record.transcript_url) &&
        !isTwitterDirectVideoHlsPlaylistUrl(record.transcript_url)
    ) {
        return record.transcript_url.trim()
    }

    const hlsVariantUrl = getLegacyTwitterHlsVariantUrl(record)
    const mp4Variants = getLegacyTwitterMp4Variants(record)
    if (!hlsVariantUrl && mp4Variants.length === 0) {
        return undefined
    }

    return getPreferredTwitterTranscriptSourceUrl({
        hlsVariantUrl,
        mp4Variants,
    })
}

function getLegacyVideoMatchKeys(record: LegacyTwitterVideoRecord): string[] {
    const keys = new Set<string>()
    if (isNonEmptyString(record.original_url)) {
        keys.add(record.original_url.trim())
    }
    if (isNonEmptyString(record.transcript_url)) {
        keys.add(record.transcript_url.trim())
    }
    if (isNonEmptyString(record.preview_url)) {
        keys.add(record.preview_url.trim())
    }

    for (const variant of getLegacyTwitterMp4Variants(record)) {
        keys.add(variant.url)
    }

    return Array.from(keys)
}

function matchesLegacyVideoRecord(params: {
    entry: VideoMediaEntry
    record: LegacyTwitterVideoRecord
}): boolean {
    const entryKeys = new Set<string>()
    if (isNonEmptyString(params.entry.original_url)) {
        entryKeys.add(params.entry.original_url.trim())
    }
    if (isNonEmptyString(params.entry.thumbnail?.original_url)) {
        entryKeys.add(params.entry.thumbnail.original_url.trim())
    }

    if (entryKeys.size === 0) {
        return false
    }

    return getLegacyVideoMatchKeys(params.record).some((key) =>
        entryKeys.has(key),
    )
}

function uuidBytesToString(bytes: Uint8Array): string {
    const hex = Array.from(bytes)
        .map((byte) => byte.toString(16).padStart(2, '0'))
        .join('')

    return [
        hex.slice(0, 8),
        hex.slice(8, 12),
        hex.slice(12, 16),
        hex.slice(16, 20),
        hex.slice(20, 32),
    ].join('-')
}

function uuidStringToBytes(uuid: string): Uint8Array {
    const hex = uuid.replace(/-/g, '')
    if (hex.length !== 32) {
        throw new Error(`Invalid UUID namespace: ${uuid}`)
    }

    const bytes = new Uint8Array(16)
    for (let index = 0; index < 16; index += 1) {
        bytes[index] = Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16)
    }

    return bytes
}

async function createDeterministicUuid(name: string): Promise<string> {
    const subtleCrypto = globalThis.crypto?.subtle
    if (!subtleCrypto) {
        throw new Error('crypto.subtle is not available for UUID generation')
    }

    const namespaceBytes = uuidStringToBytes(TWITTER_MEDIA_ASSET_NAMESPACE)
    const nameBytes = new TextEncoder().encode(name)
    const input = new Uint8Array(namespaceBytes.length + nameBytes.length)
    input.set(namespaceBytes, 0)
    input.set(nameBytes, namespaceBytes.length)

    const digest = await subtleCrypto.digest('SHA-1', input)
    const bytes = new Uint8Array(digest.slice(0, 16))
    bytes[6] = (bytes[6] & 0x0f) | 0x50
    bytes[8] = (bytes[8] & 0x3f) | 0x80

    return uuidBytesToString(bytes)
}

async function ensureTwitterMediaAssetId(params: {
    contentEntityId: string
    kind: MediaAssetKind
    index: number
    entry: ImageMediaEntry
}): Promise<string> {
    if (isNonEmptyString(params.entry.asset_id)) {
        return params.entry.asset_id.trim()
    }

    const originalUrl = isNonEmptyString(params.entry.original_url)
        ? params.entry.original_url.trim()
        : ''

    return createDeterministicUuid(
        `twitter-media:${params.contentEntityId}:${params.kind}:${params.index}:${originalUrl}`,
    )
}

export async function buildTwitterMediaBackfillPlan(params: {
    contentEntityId: string
    metadata: unknown
}): Promise<TwitterMediaBackfillPlan> {
    const normalizedMedia = normalizeTwitterMediaEntries(params.metadata)
    const legacyVideoRecords = getLegacyTwitterVideoRecords(params.metadata)
    const usedLegacyVideoIndexes = new Set<number>()

    const plannedMedia: TweetContentEntity['media'] = []
    const transcriptSourceUrlsByVideoKey: Record<string, string> = {}

    let imageCount = 0
    let videoCount = 0
    let thumbnailCount = 0

    for (const entry of normalizedMedia) {
        if (entry.type === 'image') {
            const assetId = await ensureTwitterMediaAssetId({
                contentEntityId: params.contentEntityId,
                kind: 'image',
                index: imageCount,
                entry,
            })

            plannedMedia.push({
                ...entry,
                asset_id: assetId,
            })
            imageCount += 1
            continue
        }

        if (entry.type !== 'video') {
            plannedMedia.push(entry)
            continue
        }

        const matchingLegacyVideoIndex = legacyVideoRecords.findIndex(
            (record, index) =>
                !usedLegacyVideoIndexes.has(index) &&
                matchesLegacyVideoRecord({
                    entry,
                    record,
                }),
        )
        if (matchingLegacyVideoIndex >= 0) {
            usedLegacyVideoIndexes.add(matchingLegacyVideoIndex)
        }

        const matchingLegacyVideo =
            matchingLegacyVideoIndex >= 0
                ? legacyVideoRecords[matchingLegacyVideoIndex]
                : undefined
        const transcriptSourceUrl =
            getLegacyTranscriptSourceUrl(matchingLegacyVideo) ??
            (isNonEmptyString(entry.original_url)
                ? entry.original_url.trim()
                : undefined)

        const nextThumbnail = entry.thumbnail
            ? {
                  ...entry.thumbnail,
                  asset_id: await ensureTwitterMediaAssetId({
                      contentEntityId: params.contentEntityId,
                      kind: 'thumbnail',
                      index: thumbnailCount,
                      entry: entry.thumbnail,
                  }),
              }
            : undefined

        const videoKey = nextThumbnail?.original_url ?? entry.original_url
        if (
            isNonEmptyString(videoKey) &&
            isNonEmptyString(transcriptSourceUrl)
        ) {
            transcriptSourceUrlsByVideoKey[videoKey.trim()] =
                transcriptSourceUrl.trim()
        }
        if (!hasTranscript(entry) && !isNonEmptyString(transcriptSourceUrl)) {
            throw new Error(
                `Twitter video entry for ${params.contentEntityId} is missing a usable transcript source URL`,
            )
        }

        plannedMedia.push({
            ...entry,
            ...(nextThumbnail ? { thumbnail: nextThumbnail } : {}),
        })
        videoCount += 1
        if (nextThumbnail) {
            thumbnailCount += 1
        }
    }

    return {
        media: plannedMedia,
        transcriptSourceUrlsByVideoKey,
        counts: {
            images: imageCount,
            videos: videoCount,
            thumbnails: thumbnailCount,
        },
    }
}
