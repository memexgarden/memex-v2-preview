import { convertReferencePacketToYAML } from './reference-packet-yaml'
import { getMemexSourcePacketMetadata } from './memex-source-packets'
import type { AiRuntimeSourcePacket } from './sources'

type SourcePromptRoot = {
    id: string
    type: 'web' | 'youtube'
    title: string
    url?: string
    references: Array<{ contentEntityId: string; text: string }>
}

/** Numbers belong to the execution's in-memory, first-seen source registry. */
export function formatAiRuntimeSourcesAsYAML(params: {
    sourcePackets: readonly AiRuntimeSourcePacket[]
    registeredSourcePackets?: readonly AiRuntimeSourcePacket[]
}): string {
    const registered = params.registeredSourcePackets ?? params.sourcePackets
    const refNumberByContentEntityId = new Map(
        registered.map((packet, index) => [packet.id, index + 1]),
    )
    const roots = new Map<string, SourcePromptRoot>()
    const annotations: string[] = []
    for (const packet of params.sourcePackets) {
        const refNumber = refNumberByContentEntityId.get(packet.id)
        if (refNumber === undefined) {
            throw new Error(`Source ${packet.id} has no execution reference`)
        }
        const metadata = getMemexSourcePacketMetadata(packet)
        const title = packet.title?.trim() ?? ''
        const text = packet.segments.map((segment) => segment.text).join('\n\n')
        if (metadata.kind) {
            const segment = packet.segments[0]
            if (
                !packet.contentEntityId?.trim() ||
                !metadata.rootContentEntityId ||
                !metadata.rootUrl ||
                !title ||
                packet.segments.length !== 1 ||
                segment?.id !== packet.contentEntityId ||
                !text.trim()
            ) {
                throw new Error(`Malformed Memex source packet ${packet.id}`)
            }
        }
        if (metadata.kind === 'user_annotation') {
            annotations.push(
                `- {{ref-${refNumber}}}\n  type: annotation\n  pageTitle: ${JSON.stringify(title)}\n  comment: ${JSON.stringify(text)}`,
            )
            continue
        }
        const rootId = metadata.rootContentEntityId ?? packet.id
        const root: SourcePromptRoot = roots.get(rootId) ?? {
            id: rootId,
            type: packet.type === 'youtube_video' ? 'youtube' : 'web',
            title,
            url: metadata.rootUrl,
            references: [],
        }
        if (root.title !== title || root.url !== metadata.rootUrl) {
            throw new Error(`Conflicting metadata for Memex source ${rootId}`)
        }
        root.references.push({ contentEntityId: packet.id, text })
        roots.set(rootId, root)
    }
    return [
        ...[...roots.values()].map((root) =>
            convertReferencePacketToYAML({
                rootContentEntity: root,
                promptReferences: root.references,
                refNumberByContentEntityId,
            }),
        ),
        ...annotations,
    ].join('\n\n')
}
