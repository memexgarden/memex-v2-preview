import type { JSONContent } from '@app/common/types/tiptap-json-content'

export function applyCitationRootFallbacks(
    value: JSONContent,
    rootIdByCitationId: ReadonlyMap<string, string>,
): JSONContent {
    const attrs = value.attrs ? { ...value.attrs } : undefined
    const citationId =
        typeof attrs?.content_id === 'string'
            ? attrs.content_id
            : typeof attrs?.contentId === 'string'
              ? attrs.contentId
              : undefined
    const rootId = citationId ? rootIdByCitationId.get(citationId) : undefined
    return {
        ...value,
        ...(attrs
            ? {
                  attrs: rootId
                      ? {
                            ...attrs,
                            content_id: rootId,
                            citation_content_id: citationId,
                        }
                      : attrs,
              }
            : {}),
        ...(value.content
            ? {
                  content: value.content.map((child) =>
                      applyCitationRootFallbacks(child, rootIdByCitationId),
                  ),
              }
            : {}),
    }
}
