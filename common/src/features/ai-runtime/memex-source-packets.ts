import type {
    AgentSource,
    AgentSourceAnnotation,
    AgentSourceDocument,
} from '../page-interactions/cloud-functions/types'
import type { AiRuntimeJsonObject } from './json'
import type { AiRuntimeSourcePacket } from './sources'

export const MEMEX_SOURCE_PACKET_VERSION = 'memex-source-v1'

export type MemexSourceKind = 'content_block' | 'user_annotation'

export type MemexSourcePacketMetadata = {
    rootContentEntityId?: string
    rootUrl?: string
    kind?: MemexSourceKind
}

function getRecord(value: unknown): Record<string, unknown> {
    return value != null && typeof value === 'object' && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : {}
}

export function getMemexSourcePacketMetadata(
    value: unknown,
): MemexSourcePacketMetadata {
    const packet = getRecord(value)
    const metadata = getRecord(packet.metadata)
    const kind = metadata.kind
    return {
        rootContentEntityId:
            typeof metadata.rootContentEntityId === 'string'
                ? metadata.rootContentEntityId
                : undefined,
        rootUrl:
            typeof metadata.rootUrl === 'string' ? metadata.rootUrl : undefined,
        kind:
            kind === 'content_block' || kind === 'user_annotation'
                ? kind
                : undefined,
    }
}

async function createSha256Digest(value: string): Promise<string> {
    const digest = await crypto.subtle.digest(
        'SHA-256',
        new TextEncoder().encode(value),
    )
    return [...new Uint8Array(digest)]
        .map((byte) => byte.toString(16).padStart(2, '0'))
        .join('')
}

export async function createMemexSourcePackets(
    params:
        | {
              sources: AgentSource[]
              annotations: AgentSourceAnnotation[]
              metadata?: AiRuntimeJsonObject
          }
        | {
              /** @deprecated Use the normalized sources and annotations fields. */
              documents: AgentSourceDocument[]
              metadata?: AiRuntimeJsonObject
          },
): Promise<AiRuntimeSourcePacket[]> {
    if ('documents' in params) {
        return createMemexSourcePackets({
            sources: params.documents.map((document) => ({
                contentEntityId: document.id,
                title: document.title,
                url: `memex://content/${document.id}`,
                chunks: document.content_blocks.map((block) => ({
                    contentEntityId: block.id,
                    text: block.text,
                    url: `memex://content/${document.id}`,
                })),
            })),
            annotations: params.documents.flatMap((document) =>
                document.user_annotations.map((annotation) => ({
                    contentEntityId: annotation.id,
                    sourceContentEntityId: document.id,
                    text: annotation.text,
                })),
            ),
            metadata: params.metadata,
        })
    }
    const packets: AiRuntimeSourcePacket[] = []
    const sourceIds = new Set<string>()
    const sourcesById = new Map(
        params.sources.map((source) => [source.contentEntityId, source]),
    )

    for (const source of params.sources) {
        const rootContentEntityId = source.contentEntityId.trim()
        const title = source.title.trim()
        if (
            !rootContentEntityId ||
            !title ||
            !source.url.trim() ||
            source.chunks.length === 0
        ) {
            throw new Error(
                'Full-content source registration received an incomplete source',
            )
        }

        for (const chunk of source.chunks) {
            const sourceId = chunk.contentEntityId.trim()
            const text = chunk.text.trim()
            if (!sourceId || !text || !chunk.url.trim()) {
                throw new Error(
                    'Full-content source registration requires citable chunks with non-empty IDs, text, and URLs',
                )
            }
            if (sourceIds.has(sourceId)) {
                throw new Error(
                    `Full-content source registration received duplicate source ID ${sourceId}`,
                )
            }
            sourceIds.add(sourceId)
            const hasStartTime = Number.isFinite(chunk.startTime)
            packets.push({
                id: sourceId,
                type: hasStartTime ? 'youtube_video' : 'memex_content',
                version: MEMEX_SOURCE_PACKET_VERSION,
                digest: await createSha256Digest(text),
                title,
                url: chunk.url,
                contentEntityId: sourceId,
                segments: [
                    {
                        id: sourceId,
                        text,
                        ...(hasStartTime
                            ? {
                                  location: {
                                      type: 'video_time' as const,
                                      startMs: Math.round(
                                          chunk.startTime! * 1000,
                                      ),
                                      ...(Number.isFinite(chunk.endTime)
                                          ? {
                                                endMs: Math.round(
                                                    chunk.endTime! * 1000,
                                                ),
                                            }
                                          : {}),
                                  },
                              }
                            : {}),
                    },
                ],
                metadata: {
                    ...(params.metadata ?? {}),
                    rootContentEntityId,
                    rootUrl: source.url,
                    kind: 'content_block',
                },
            })
        }
    }

    for (const annotation of params.annotations) {
        const sourceId = annotation.contentEntityId.trim()
        const rootContentEntityId = annotation.sourceContentEntityId.trim()
        const text = annotation.text.trim()
        const source = sourcesById.get(rootContentEntityId)
        if (!sourceId || !rootContentEntityId || !text || !source) {
            throw new Error(
                'Full-content source registration received an incomplete annotation',
            )
        }
        if (sourceIds.has(sourceId)) {
            throw new Error(
                `Full-content source registration received duplicate source ID ${sourceId}`,
            )
        }
        sourceIds.add(sourceId)
        packets.push({
            id: sourceId,
            type: 'memex_content',
            version: MEMEX_SOURCE_PACKET_VERSION,
            digest: await createSha256Digest(text),
            title: source.title,
            url: source.url,
            contentEntityId: sourceId,
            segments: [{ id: sourceId, text }],
            metadata: {
                ...(params.metadata ?? {}),
                rootContentEntityId,
                rootUrl: source.url,
                kind: 'user_annotation',
            },
        })
    }

    if (packets.length === 0) {
        throw new Error(
            'Full-content source registration received no citable sources',
        )
    }
    return packets
}
