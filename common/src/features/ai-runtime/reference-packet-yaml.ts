import type { ContentEntity } from '@app/common/features/page-interactions/types'

export type PromptReference = {
    contentEntityId: string
    text: string
}

function getTitle(entity: Pick<ContentEntity, 'id' | 'type'>): string {
    const record = entity as unknown as Record<string, unknown>
    for (const key of ['title', 'pageTitle', 'videoTitle', 'name']) {
        if (typeof record[key] === 'string' && record[key].trim()) {
            return record[key].trim()
        }
    }
    return ''
}

/**
 * The runtime packet deliberately follows the legacy convertReferencesToYAML
 * layout: one YAML document per root, containing that root's ordered chunks.
 */
export function convertReferencePacketToYAML(params: {
    rootContentEntity: Pick<ContentEntity, 'id' | 'type'>
    promptReferences: PromptReference[]
    refNumberByContentEntityId: ReadonlyMap<string, number>
}): string {
    const { rootContentEntity, promptReferences, refNumberByContentEntityId } =
        params
    const rootRefNumber = refNumberByContentEntityId.get(rootContentEntity.id)
    const title = getTitle(rootContentEntity)
    const lines: string[] = []
    const isYoutube =
        rootContentEntity.type === 'youtube' ||
        rootContentEntity.type === 'youtubeShorts'

    if (isYoutube) {
        if (rootRefNumber != null) {
            lines.push(`- {{ref-${rootRefNumber}}}`)
            lines.push('  type: youtube-full-video')
        } else {
            lines.push('- type: youtube-full-video')
        }
        lines.push(`  title: ${JSON.stringify(title)}`)
        lines.push('  segments:')
        for (const reference of promptReferences) {
            const refNumber = refNumberByContentEntityId.get(
                reference.contentEntityId,
            )
            if (refNumber == null) continue
            lines.push(`    - {{ref-${refNumber}}}`)
            lines.push(`      text: ${JSON.stringify(reference.text)}`)
        }
        return lines.join('\n')
    }

    if (rootContentEntity.type === 'selector') {
        const reference = promptReferences[0]
        const refNumber = reference
            ? refNumberByContentEntityId.get(reference.contentEntityId)
            : rootRefNumber
        return [
            `- {{ref-${refNumber ?? 1}}}`,
            `  content: ${JSON.stringify(reference?.text ?? '')}`,
        ].join('\n')
    }

    lines.push('- type: page')
    lines.push(`  title: ${JSON.stringify(title)}`)
    lines.push('  elements:')
    for (const reference of promptReferences) {
        const refNumber = refNumberByContentEntityId.get(
            reference.contentEntityId,
        )
        if (refNumber == null) continue
        lines.push(`    - {{ref-${refNumber}}}`)
        lines.push(`      paragraph: ${JSON.stringify(reference.text)}`)
    }
    return lines.join('\n')
}
