import {
    ANNOTATION_REFERENCE_ID_ATTR_KEYS,
    type JSONContent,
} from './save-content-entity-shared'

export function remapAnnotationContentReferenceIds(
    content: JSONContent,
    savedReferenceIdsByClientId: Map<string, string>,
): JSONContent {
    const remapNode = (node: JSONContent): JSONContent => {
        const nextContent = node.content?.map(remapNode)
        let nextAttrs = node.attrs

        if (node.attrs && typeof node.attrs === 'object') {
            for (const key of ANNOTATION_REFERENCE_ID_ATTR_KEYS) {
                const currentValue = node.attrs[key]
                if (
                    typeof currentValue !== 'string' ||
                    !savedReferenceIdsByClientId.has(currentValue)
                ) {
                    continue
                }

                nextAttrs = {
                    ...(nextAttrs ?? {}),
                    [key]:
                        savedReferenceIdsByClientId.get(currentValue) ??
                        currentValue,
                }
            }
        }

        return {
            ...node,
            ...(nextAttrs !== node.attrs ? { attrs: nextAttrs } : {}),
            ...(nextContent !== node.content ? { content: nextContent } : {}),
        }
    }

    return remapNode(content)
}
