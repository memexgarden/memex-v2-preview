import { z } from 'zod'
import type { AiRuntimeJsonObject, AiRuntimeJsonValue } from './json'

export type AiRuntimeSourceType =
    | 'webpage'
    | 'youtube_video'
    | 'audio'
    | 'document'
    | 'memex_content'
    | 'text'
    | 'other'

export type AiRuntimeSourceLocation =
    | {
          type: 'webpage_block'
          blockId?: string
          blockIndex?: number
      }
    | {
          type: 'video_time'
          startMs: number
          endMs?: number
      }
    | {
          type: 'audio_time'
          startMs: number
          endMs?: number
          speaker?: string
      }
    | {
          type: 'document_page'
          page: number
      }
    | {
          type: 'text_range'
          start: number
          end: number
      }
    | {
          type: 'custom'
          value: AiRuntimeJsonObject
      }

export interface AiRuntimeSourceSegment {
    id: string
    text: string
    location?: AiRuntimeSourceLocation
    metadata?: AiRuntimeJsonObject
}

export interface AiRuntimeSourcePacket {
    id: string
    type: AiRuntimeSourceType
    version: string
    digest: string
    title?: string
    url?: string
    contentEntityId?: string
    mimeType?: string
    segments: AiRuntimeSourceSegment[]
    metadata?: AiRuntimeJsonObject
}

export const AI_RUNTIME_SOURCE_REGISTRATION_ENVELOPE_VERSION = 2 as const
export const AI_RUNTIME_SOURCE_REGISTRATION_ENVELOPE_META_KEY =
    'memex/source-registration'
export const AI_RUNTIME_SOURCE_PROTOCOL_HEADER = 'x-memex-source-protocol'

export interface AiRuntimeSourceRegistrationEnvelope {
    version: 1 | typeof AI_RUNTIME_SOURCE_REGISTRATION_ENVELOPE_VERSION
    /** Legacy/self-contained registration form used by initial execution sources. */
    sourcePackets?: AiRuntimeSourcePacket[]
    /** Slim MCP registration form; packet text is read from structuredContent. */
    sourceIds?: string[]
    /** Canonical root content entities affected by this packet delta. */
    contentEntityIds: string[]
    /** Existing ingestion jobs that aftermath processing must await. */
    contentProcessingRequestIds: string[]
}

export interface AiRuntimeSourceRegistry {
    /** Packets stay in first-seen order so ref-N handles remain stable. */
    packets: AiRuntimeSourcePacket[]
    packetsById: Map<string, AiRuntimeSourcePacket>
}

export interface AiRuntimeSourceRegistryMerge {
    packets: readonly AiRuntimeSourcePacket[]
    addedPackets: readonly AiRuntimeSourcePacket[]
}

export interface AiRuntimeCitation {
    id: string
    sourceId: string
    sourceSegmentIds: string[]
    canonicalToken?: string
    label?: string
    url?: string
    quote?: string
    location?: AiRuntimeSourceLocation
    status: 'resolved' | 'unresolved'
    metadata?: AiRuntimeJsonObject
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return value != null && typeof value === 'object' && !Array.isArray(value)
}

function requireNonEmptyString(value: unknown, field: string): string {
    if (typeof value !== 'string' || !value.trim()) {
        throw new Error(`AI runtime source packet requires ${field}`)
    }
    return value
}

const sourceTypeSchema = z.enum([
    'webpage',
    'youtube_video',
    'audio',
    'document',
    'memex_content',
    'text',
    'other',
] satisfies [AiRuntimeSourceType, ...AiRuntimeSourceType[]])

const jsonValueSchema: z.ZodType<AiRuntimeJsonValue> = z.lazy(() =>
    z.union([
        z.string(),
        z.number().finite(),
        z.boolean(),
        z.null(),
        z.array(jsonValueSchema),
        z.record(jsonValueSchema),
    ]),
)
const jsonObjectSchema = z.record(jsonValueSchema)
const optionalSourceFieldsSchema = z.object({
    title: z.string().optional(),
    url: z.string().optional(),
    contentEntityId: z.string().optional(),
    mimeType: z.string().optional(),
    metadata: jsonObjectSchema.optional(),
})
const optionalSegmentFieldsSchema = z.object({
    location: z
        .discriminatedUnion('type', [
            z.object({
                type: z.literal('webpage_block'),
                blockId: z.string().optional(),
                blockIndex: z.number().finite().optional(),
            }),
            z.object({
                type: z.literal('video_time'),
                startMs: z.number().finite(),
                endMs: z.number().finite().optional(),
            }),
            z.object({
                type: z.literal('audio_time'),
                startMs: z.number().finite(),
                endMs: z.number().finite().optional(),
                speaker: z.string().optional(),
            }),
            z.object({
                type: z.literal('document_page'),
                page: z.number().finite(),
            }),
            z.object({
                type: z.literal('text_range'),
                start: z.number().finite(),
                end: z.number().finite(),
            }),
            z.object({ type: z.literal('custom'), value: jsonObjectSchema }),
        ])
        .optional(),
    metadata: jsonObjectSchema.optional(),
})

function getOptionalMetadataString(
    packet: AiRuntimeSourcePacket,
    field: string,
): string | undefined {
    const value = packet.metadata?.[field]
    return typeof value === 'string' ? value : undefined
}

function stableJson(value: unknown): string {
    if (Array.isArray(value)) {
        return `[${value.map((item) => stableJson(item)).join(',')}]`
    }
    if (isRecord(value)) {
        return `{${Object.keys(value)
            .sort()
            .filter((key) => value[key] !== undefined)
            .map((key) => `${JSON.stringify(key)}:${stableJson(value[key])}`)
            .join(',')}}`
    }
    return JSON.stringify(value) ?? 'undefined'
}

export function validateAiRuntimeSourcePacket(
    value: unknown,
): AiRuntimeSourcePacket {
    if (!isRecord(value)) {
        throw new Error('AI runtime source packet must be an object')
    }
    requireNonEmptyString(value.id, 'a non-empty ID')
    if (!sourceTypeSchema.safeParse(value.type).success) {
        throw new Error(
            'AI runtime source packet requires a supported source type',
        )
    }
    requireNonEmptyString(value.version, 'a version')
    requireNonEmptyString(value.digest, 'a digest')
    optionalSourceFieldsSchema.parse(value)
    if (!Array.isArray(value.segments) || value.segments.length === 0) {
        throw new Error('AI runtime source packet requires source segments')
    }
    const segmentIds = new Set<string>()
    for (const segment of value.segments) {
        if (!isRecord(segment)) {
            throw new Error('AI runtime source segment must be an object')
        }
        const segmentId = requireNonEmptyString(
            segment.id,
            'a non-empty segment ID',
        )
        requireNonEmptyString(segment.text, 'non-empty segment text')
        optionalSegmentFieldsSchema.parse(segment)
        if (segmentIds.has(segmentId)) {
            throw new Error(
                `AI runtime source packet ${String(value.id)} has duplicate segment ID ${segmentId}`,
            )
        }
        segmentIds.add(segmentId)
    }
    return value as unknown as AiRuntimeSourcePacket
}

export function areAiRuntimeSourcePacketsRegistrationEquivalent(
    left: AiRuntimeSourcePacket,
    right: AiRuntimeSourcePacket,
): boolean {
    return (
        left.id === right.id &&
        left.digest === right.digest &&
        left.version === right.version &&
        left.contentEntityId === right.contentEntityId &&
        getOptionalMetadataString(left, 'rootContentEntityId') ===
            getOptionalMetadataString(right, 'rootContentEntityId') &&
        getOptionalMetadataString(left, 'rootUrl') ===
            getOptionalMetadataString(right, 'rootUrl') &&
        getOptionalMetadataString(left, 'kind') ===
            getOptionalMetadataString(right, 'kind') &&
        stableJson(left.segments) === stableJson(right.segments)
    )
}

export function createAiRuntimeSourceRegistry(
    initialPackets: readonly AiRuntimeSourcePacket[] = [],
): AiRuntimeSourceRegistry {
    const registry: AiRuntimeSourceRegistry = {
        packets: [],
        packetsById: new Map(),
    }
    mergeAiRuntimeSourcePackets(registry, initialPackets)
    return registry
}

export function mergeAiRuntimeSourcePackets(
    registry: AiRuntimeSourceRegistry,
    packetDelta: readonly AiRuntimeSourcePacket[],
): AiRuntimeSourceRegistryMerge {
    const acceptedPacketsById = new Map(registry.packetsById)
    const addedPackets: AiRuntimeSourcePacket[] = []

    for (const candidate of packetDelta) {
        const packet = validateAiRuntimeSourcePacket(candidate)
        const existing = acceptedPacketsById.get(packet.id)
        if (existing) {
            if (
                !areAiRuntimeSourcePacketsRegistrationEquivalent(
                    existing,
                    packet,
                )
            ) {
                throw new Error(
                    `Conflicting AI runtime source packet ${packet.id}`,
                )
            }
            continue
        }
        acceptedPacketsById.set(packet.id, packet)
        addedPackets.push(packet)
    }

    for (const packet of addedPackets) {
        registry.packetsById.set(packet.id, packet)
        registry.packets.push(packet)
    }
    return { packets: registry.packets, addedPackets }
}

function parseIdDelta(value: unknown, field: string): string[] {
    if (!Array.isArray(value)) {
        throw new Error(
            `AI runtime source-registration envelope requires ${field}`,
        )
    }
    const ids: string[] = []
    const seen = new Set<string>()
    for (const candidate of value) {
        if (typeof candidate !== 'string' || !candidate.trim()) {
            throw new Error(
                `AI runtime source-registration envelope has an invalid ${field} entry`,
            )
        }
        const id = candidate.trim()
        if (!seen.has(id)) {
            seen.add(id)
            ids.push(id)
        }
    }
    return ids
}

export function parseAiRuntimeSourceRegistrationEnvelope(
    value: unknown,
): AiRuntimeSourceRegistrationEnvelope {
    if (!isRecord(value)) {
        throw new Error(
            'AI runtime source-registration envelope must be an object',
        )
    }
    if (
        value.version !== 1 &&
        value.version !== AI_RUNTIME_SOURCE_REGISTRATION_ENVELOPE_VERSION
    ) {
        throw new Error(
            `Unsupported AI runtime source-registration protocol version ${String(value.version)}`,
        )
    }
    const hasSourcePackets = Array.isArray(value.sourcePackets)
    const hasSourceIds = Array.isArray(value.sourceIds)
    if (value.version === 1 && !hasSourcePackets) {
        throw new Error(
            'AI runtime source-registration protocol version 1 requires sourcePackets',
        )
    }
    if (hasSourcePackets === hasSourceIds) {
        throw new Error(
            'AI runtime source-registration envelope requires exactly one source registration form',
        )
    }
    return {
        version: value.version,
        ...(hasSourcePackets
            ? {
                  sourcePackets: (value.sourcePackets as unknown[]).map(
                      validateAiRuntimeSourcePacket,
                  ),
              }
            : { sourceIds: parseIdDelta(value.sourceIds, 'sourceIds') }),
        contentEntityIds: parseIdDelta(
            value.contentEntityIds,
            'contentEntityIds',
        ),
        contentProcessingRequestIds: parseIdDelta(
            value.contentProcessingRequestIds,
            'contentProcessingRequestIds',
        ),
    }
}

export function getAiRuntimeSourceReferenceId(index: number): string {
    return `ref-${index + 1}`
}

export function getAiRuntimeSourceReferenceToken(index: number): string {
    return `{{${getAiRuntimeSourceReferenceId(index)}}}`
}
