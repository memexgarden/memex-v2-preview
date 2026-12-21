import type { ContentEntityReference } from '@app/common/features/page-interactions/types'
import type { NormalizedContentReferences } from '../types'

function areStringArraysEqual(left: string[], right: string[]): boolean {
    return (
        left.length === right.length &&
        left.every((value, index) => value === right[index])
    )
}

function areContentEntityReferencesEqual(
    left: ContentEntityReference[],
    right: ContentEntityReference[],
): boolean {
    return (
        left.length === right.length &&
        left.every((reference, index) => {
            const other = right[index]
            return (
                other != null &&
                reference.id === other.id &&
                reference.type === other.type &&
                reference.visibility === other.visibility
            )
        })
    )
}

function areRelationshipCountsEqual(
    left?: NormalizedContentReferences['relationshipCounts'],
    right?: NormalizedContentReferences['relationshipCounts'],
): boolean {
    return (
        left?.replyCount === right?.replyCount &&
        left?.quoteCount === right?.quoteCount
    )
}

export function areNormalizedContentReferencesEqual(
    left: NormalizedContentReferences | undefined,
    right: NormalizedContentReferences | undefined,
): boolean {
    if (left === right) {
        return true
    }
    if (left == null || right == null) {
        return false
    }

    return (
        areContentEntityReferencesEqual(
            left.contentEntityIds,
            right.contentEntityIds,
        ) &&
        areStringArraysEqual(left.tagIds, right.tagIds) &&
        areRelationshipCountsEqual(
            left.relationshipCounts,
            right.relationshipCounts,
        )
    )
}
