import type { JSONContent } from '@app/common/types/tiptap-json-content'
import { SelectorEntity, TagEntity } from '../../page-interactions/types'
import {
    TAG_REFERENCE_PREFIX,
    parsePrefixedReferenceId,
} from './memex-reference-ids'

interface MentionAttrs {
    contentId?: string
    content_id?: string
    selectorId?: string
    selector_id?: string
    imageId?: string
    image_id?: string
    tagId?: string
    tag_id?: string
}

const pickFirstValidId = (
    attrs: MentionAttrs,
    keys: Array<keyof MentionAttrs>,
): string | undefined => {
    for (const key of keys) {
        const value = attrs[key]
        if (
            typeof value === 'string' &&
            value.trim().length > 0 &&
            value !== 'null'
        ) {
            return value
        }
    }
    return undefined
}

export function extractReferencesFromTiptapJSON(props: {
    content: JSONContent | JSONContent[]
}) {
    const references: MentionAttrs[] = []
    traverseContent(props.content, (node) => {
        if (
            node.attrs &&
            (node.attrs.contentId ||
                node.attrs.content_id ||
                node.attrs.selectorId ||
                node.attrs.selector_id ||
                node.attrs.imageId ||
                node.attrs.image_id ||
                node.attrs.tagId ||
                node.attrs.tag_id)
        ) {
            references.push(node.attrs as MentionAttrs)
        }
    })

    const referenceContentIds = new Set<string>()
    const tag_idsToUpdate = new Set<TagEntity['id']>()
    for (const ref of references) {
        const contentId = pickFirstValidId(ref, [
            'contentId',
            'content_id',
            'selectorId',
            'selector_id',
            'imageId',
            'image_id',
        ])
        if (contentId) {
            referenceContentIds.add(contentId)
            const referencedTagId = parsePrefixedReferenceId(
                contentId,
                TAG_REFERENCE_PREFIX,
            )
            if (referencedTagId) {
                tag_idsToUpdate.add(referencedTagId)
            }
        }
        const tagId = pickFirstValidId(ref, ['tagId', 'tag_id'])
        if (tagId) {
            tag_idsToUpdate.add(tagId)
        }
    }

    return {
        referenceContentIds: Array.from(referenceContentIds),
        tag_ids: Array.from(tag_idsToUpdate),
    }
}

function traverseContent(
    content: JSONContent | JSONContent[],
    callback: (node: JSONContent) => void,
) {
    if (Array.isArray(content)) {
        content.forEach((child) => traverseContent(child, callback))
        return
    }

    callback(content)

    if (content.content) {
        traverseContent(content.content, callback)
    }
}
