import type { HighlightHoverUser } from '@/features/annotations/ui/highlight-user-bubbles'
import type { HighlightAnchoringGlobalState } from './index'
import {
    findAnnotationsBySelectorId,
    jsonContentHasUserNoteContent,
} from './selector-context'

export function getAnnotationMentionUsersForSelector(
    globalState: Readonly<HighlightAnchoringGlobalState>,
    selectorId: string,
): HighlightHoverUser[] {
    const publicUserProfilesById = globalState.publicUserProfilesById ?? {}
    const currentUserId = globalState.user?.id?.trim()
    const annotations = findAnnotationsBySelectorId(globalState, selectorId)
    const uniqueUsers = new Map<string, HighlightHoverUser>()

    for (const annotation of annotations) {
        const userId = annotation.user_id?.trim()
        if (!userId || userId === currentUserId) {
            continue
        }

        const cachedProfile = publicUserProfilesById[userId]
        const hasAnnotationNote = jsonContentHasUserNoteContent(
            annotation.content,
        )
        const existingUser = uniqueUsers.get(userId)
        if (existingUser) {
            if (!existingUser.hasAnnotationNote && hasAnnotationNote) {
                uniqueUsers.set(userId, {
                    ...existingUser,
                    annotationId: annotation.id,
                    hasAnnotationNote,
                })
            }
            continue
        }

        uniqueUsers.set(userId, {
            id: userId,
            name: cachedProfile?.name ?? null,
            annotationId: annotation.id,
            hasAnnotationNote,
        })
    }

    return [...uniqueUsers.values()]
}
