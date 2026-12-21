import { parseHTML } from 'linkedom'
import type { JSONContent } from '@app/common/types/tiptap-json-content'
import { mapExternalAnnotationContentIdDeterministic } from '@app/common/features/page-interactions/id-policy'
import type { MemexV1AnnotationImage } from './contracts'

function youtubeId(url: URL): string | null {
    if (url.hostname === 'youtu.be') return url.pathname.slice(1)
    if (
        !['youtube.com', 'www.youtube.com', 'm.youtube.com'].includes(
            url.hostname,
        )
    )
        return null
    return (
        url.searchParams.get('v') ??
        /^\/(?:shorts|embed)\/([^/]+)/.exec(url.pathname)?.[1] ??
        null
    )
}

function screenshotTime(href: string, parentUrl: string): number | undefined {
    try {
        const url = new URL(href)
        const parent = new URL(parentUrl)
        if (!youtubeId(parent) || youtubeId(url) !== youtubeId(parent)) return
        const value = url.searchParams.get('t') ?? url.searchParams.get('start')
        if (value == null) return
        if (/^\d+(?:\.\d+)?$/.test(value)) return Number(value)
        const parts = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+(?:\.\d+)?)s)?$/.exec(
            value,
        )
        if (parts && parts.slice(1).some(Boolean))
            return (
                Number(parts[1] ?? 0) * 3600 +
                Number(parts[2] ?? 0) * 60 +
                Number(parts[3] ?? 0)
            )
    } catch {
        return
    }
}

export async function prepareAnnotationImageHtml(params: {
    html: string | null
    userId: string
    annotationSourceId: string
    parentUrl: string
    images: MemexV1AnnotationImage[]
}): Promise<string | null> {
    if (!params.html) return null
    const { document } = parseHTML(`<html><body>${params.html}</body></html>`)
    let timestamp: number | undefined
    for (const element of Array.from(
        document.body.querySelectorAll('a, img'),
    )) {
        if (element.tagName.toLowerCase() === 'a') {
            timestamp = screenshotTime(
                element.getAttribute('href') ?? '',
                params.parentUrl,
            )
            continue
        }
        const sourceId =
            element.getAttribute('remoteid') ||
            element.getAttribute('src') ||
            ''
        // V1 persisted the opaque remote ID in img.src, not a download URL.
        let sourceUrl: string | undefined
        if (/^https?:\/\//.test(sourceId)) {
            sourceUrl = new URL(sourceId).href
        } else if (!/^[a-zA-Z0-9_-]{1,128}$/.test(sourceId)) {
            throw new Error(
                `Unsupported V1 annotation image source in ${params.annotationSourceId}`,
            )
        }
        const id = await mapExternalAnnotationContentIdDeterministic({
            externalId: `memex-v1:${params.userId}:image:${sourceId}`,
        })
        const selectorId =
            timestamp == null
                ? undefined
                : await mapExternalAnnotationContentIdDeterministic({
                      externalId: `memex-v1:${params.userId}:annotation:${params.annotationSourceId}:screenshot:${sourceId}:${timestamp}`,
                  })
        params.images.push({
            sourceId,
            sourceUrl,
            id,
            selectorId,
            startTime: timestamp,
        })
        element.setAttribute('src', selectorId ?? id)
        timestamp = undefined
    }
    return document.body.innerHTML
}

export function hasAnnotationImages(content: JSONContent | null): boolean {
    return Boolean(
        content &&
        (content.type === 'image' ||
            content.content?.some(hasAnnotationImages)),
    )
}

export function replaceAnnotationImageNodes(content: JSONContent): JSONContent {
    if (content.type === 'image') {
        return {
            type: 'memex-reference',
            attrs: { contentId: content.attrs?.src },
        }
    }
    return {
        ...content,
        ...(content.content
            ? { content: content.content.map(replaceAnnotationImageNodes) }
            : {}),
    }
}

export function annotationTextBeforeRelationships(
    content: JSONContent,
): JSONContent {
    return {
        ...content,
        ...(content.content
            ? {
                  content: content.content
                      .filter(
                          (node) =>
                              ![
                                  'memex-reference',
                                  'memex-block-reference',
                                  'memex-inline-reference',
                                  'image',
                              ].includes(node.type ?? ''),
                      )
                      .map(annotationTextBeforeRelationships),
              }
            : {}),
    }
}

export function removeUnavailableAnnotationImageReferences(
    content: JSONContent,
    unavailableReferenceIds: ReadonlySet<string>,
): JSONContent {
    const transform = (node: JSONContent): JSONContent | null => {
        if (
            node.type === 'memex-reference' &&
            typeof node.attrs?.contentId === 'string' &&
            unavailableReferenceIds.has(node.attrs.contentId)
        )
            return null
        return {
            ...node,
            ...(node.content
                ? {
                      content: node.content
                          .map(transform)
                          .filter(
                              (child): child is JSONContent => child != null,
                          ),
                  }
                : {}),
        }
    }
    return transform(content) ?? { type: 'doc', content: [] }
}
