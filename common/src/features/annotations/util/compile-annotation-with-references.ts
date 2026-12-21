type JsonNode = {
    type?: string
    text?: string
    attrs?: Record<string, unknown>
    content?: JsonNode[] | JsonNode
    [key: string]: unknown
}

function formatTime(seconds: number): string {
    const mins = Math.floor(seconds / 60)
    const secs = Math.floor(seconds % 60)
    return `${mins}:${secs.toString().padStart(2, '0')}`
}

function traverseContent(
    content: JsonNode | JsonNode[] | undefined,
    callback: (node: JsonNode) => void,
): void {
    if (!content) return
    if (Array.isArray(content)) {
        for (const child of content) {
            traverseContent(child, callback)
        }
        return
    }

    callback(content)
    traverseContent(content.content, callback)
}

function extractTextFromTiptapJSON(content: JsonNode): string {
    let textContent = ''

    traverseContent(content, (node) => {
        if (node.type === 'text' && typeof node.text === 'string') {
            textContent += node.text
        }
    })

    return textContent
}

export function compileReferenceText(
    entity: Record<string, unknown>,
    contentEntitiesCache: Record<string, unknown>,
): string {
    if (entity.type !== 'selector') {
        if (entity.type === 'twitter') {
            return (
                (entity.text as string | undefined) ||
                (entity.title as string | undefined) ||
                ''
            )
        }
        if (entity.type === 'twitterProfile') {
            const authorName = (entity.author_name as string | undefined) || ''
            const authorHandle =
                (entity.author_handle as string | undefined) || ''
            const description = (entity.description as string | undefined) || ''
            return [
                authorName,
                authorHandle ? `@${authorHandle}` : '',
                description,
            ]
                .filter(Boolean)
                .join('\n')
        }
        if (entity.type === 'reddit') {
            const title = (entity.title as string | undefined) || ''
            const text = (entity.text as string | undefined) || ''
            return [title, text].filter(Boolean).join('\n')
        }
        if (entity.type === 'web') {
            return (entity.title as string | undefined) || ''
        }
        if (entity.type === 'youtube' || entity.type === 'youtubeShorts') {
            return (entity.title as string | undefined) || ''
        }
        return (
            (entity.title as string | undefined) ||
            (entity.source_title as string | undefined) ||
            (entity.description as string | undefined) ||
            ''
        )
    }

    const selectorType = (entity.selector_type as string | undefined) ?? ''
    switch (selectorType) {
        case 'text-selector':
        case 'page-segment': {
            const selectorContent = entity.content as JsonNode | undefined
            const textFromNestedContent = selectorContent
                ? extractTextFromTiptapJSON(selectorContent).trim()
                : ''
            if (textFromNestedContent) {
                return textFromNestedContent
            }
            return (entity.quote as string | undefined) ?? ''
        }

        case 'youtube-range-selector':
        case 'video_transcript':
        case 'transcript-segment':
        case 'youtube-segment': {
            const parts: string[] = []
            const targetId = entity.target_id as string | undefined
            if (targetId) {
                const targetVideo = contentEntitiesCache[targetId] as
                    | Record<string, unknown>
                    | undefined
                const title = (targetVideo?.title as string | undefined) ?? ''
                if (title) parts.push(`title: ${title}`)
            }

            const transcript = entity.text as string | undefined
            if (transcript) parts.push(`transcript: ${transcript}`)
            return parts.join('\n')
        }

        case 'youtube-screenshot': {
            const startTime = entity.start_time as number | undefined
            const timeStr =
                typeof startTime === 'number'
                    ? formatTime(startTime)
                    : 'unknown'
            const text =
                (entity.text as string | undefined) ??
                (entity.description as string | undefined)
            return text
                ? `Screenshot at ${timeStr}\n${text}`
                : `Screenshot at ${timeStr}`
        }

        case 'image':
            return (
                (entity.description as string | undefined) ||
                (entity.alt_text as string | undefined) ||
                'Image'
            )

        default:
            return ''
    }
}

function pickMemexReferenceContentId(node: JsonNode): string | null {
    if (
        node.type !== 'memex-reference' ||
        !node.attrs ||
        typeof node.attrs !== 'object'
    ) {
        return null
    }
    const attrs = node.attrs as Record<string, unknown>
    const pickId = (value: unknown): string | null => {
        if (typeof value !== 'string') {
            return null
        }
        const trimmed = value.trim()
        if (trimmed === '' || trimmed === 'null') {
            return null
        }
        return trimmed
    }
    const pickImageId = (value: unknown): string | null => {
        const normalized = pickId(value)
        if (!normalized) {
            return null
        }
        const normalizedIdentifier = normalized.split('?')[0].split('#')[0]
        const fileName =
            normalizedIdentifier.split('/').pop() ?? normalizedIdentifier
        const lastDotIndex = fileName.lastIndexOf('.')
        if (lastDotIndex <= 0) {
            return fileName
        }
        return fileName.slice(0, lastDotIndex)
    }

    return (
        pickId(attrs.selectorId) ??
        pickId(attrs.selector_id) ??
        pickImageId(attrs.imageId) ??
        pickImageId(attrs.image_id) ??
        pickId(attrs.contentId) ??
        pickId(attrs.content_id)
    )
}

export function extractMemexReferenceContentIdsFromTiptapJSON(
    annotationContent: unknown,
): string[] {
    if (!annotationContent || typeof annotationContent !== 'object') {
        return []
    }

    const seen = new Set<string>()
    const orderedIds: string[] = []

    traverseContent(annotationContent as JsonNode, (node) => {
        const id = pickMemexReferenceContentId(node)
        if (!id || seen.has(id)) {
            return
        }
        seen.add(id)
        orderedIds.push(id)
    })

    return orderedIds
}

export function compileAnnotationWithReferences(params: {
    annotationContent: unknown
    referenceIds: string[]
    contentEntitiesCache: Record<string, unknown>
}): string {
    const { annotationContent } = params

    // Annotation references are now resolved through explicit relationships,
    // so the stored plain-text field should only contain the user's inline text.
    return annotationContent && typeof annotationContent === 'object'
        ? extractTextFromTiptapJSON(annotationContent as JsonNode).trim()
        : ''
}
