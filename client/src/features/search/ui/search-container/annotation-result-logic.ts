import { Logic, type TaskState } from '@app/common/features/core/logic/logic'
import {
    AnnotationEntity,
    ContentEntity,
    ContentEntityReference,
} from '@app/common/features/page-interactions/types'
import { getContentEntityReferenceIds } from '@app/common/features/page-interactions/types'
import { type CachedContentEntity } from '@/ui-scripts/content-entity-cache'
import type { ExtUIContextType } from '@/ui-scripts/types'
import type { JSONContent } from '@app/common/types/tiptap-json-content'
import type { OpenSearchResultContext } from './types'

export const getLegacyReferenceContentIds = (
    entity: ContentEntity,
): string[] =>
    'reference_content_ids' in entity &&
    Array.isArray(entity.reference_content_ids)
        ? entity.reference_content_ids
        : []

export const shouldOpenPdfSelectionInCurrentTab = (
    deps: Pick<
        OpenSearchResultContext,
        'displayContext' | 'dashboardViewType' | 'globalLogic'
    >,
): boolean =>
    deps.displayContext === 'dashboard' &&
    deps.globalLogic.state.deviceInfo.isTouchDevice === true &&
    (deps.dashboardViewType === 'mobilePhone' ||
        deps.dashboardViewType === 'mobileTablet')

const resolveAnnotationEditTargetId = (params: {
    annotation: AnnotationEntity
    contentEntities: Record<string, CachedContentEntity>
    referencesByContentEntityId: Record<
        string,
        { contentEntityIds?: ContentEntityReference[] } | undefined
    >
}): string | null => {
    const cachedReferences =
        params.referencesByContentEntityId[params.annotation.id]
            ?.contentEntityIds
    const relatedContentIds = cachedReferences
        ? getContentEntityReferenceIds(cachedReferences)
        : (params.annotation.reference_content_ids ?? [])

    for (const relatedId of relatedContentIds) {
        const relatedEntity = params.contentEntities[relatedId]
        if (!relatedEntity) {
            continue
        }
        if (
            relatedEntity.type !== 'selector' &&
            relatedEntity.type !== 'annotation' &&
            relatedEntity.id !== params.annotation.id
        ) {
            return relatedEntity.id
        }
    }

    for (const relatedId of relatedContentIds) {
        const relatedEntity = params.contentEntities[relatedId]
        if (relatedEntity?.type !== 'selector') {
            continue
        }

        const targetId = relatedEntity.target_id
        const targetEntity = targetId
            ? params.contentEntities[targetId]
            : undefined
        if (
            targetEntity != null &&
            targetEntity.type !== 'selector' &&
            targetEntity.type !== 'annotation' &&
            targetEntity.id !== params.annotation.id
        ) {
            return targetEntity.id
        }
    }

    return null
}

const getReplyParentContentEntityId = (params: {
    contentId: string
    referencesByContentEntityId: ExtUIContextType['globalState']['referencesByContentEntityId']
}): string | null => {
    for (const [parentContentEntityId, references] of Object.entries(
        params.referencesByContentEntityId,
    )) {
        const hasReplyReference = references.contentEntityIds.some(
            (reference) =>
                reference.type === 'reply' && reference.id === params.contentId,
        )
        if (hasReplyReference) {
            return parentContentEntityId
        }
    }

    return null
}

export const buildDirectReplyNotesStack = (params: {
    contentId: string
    referencesByContentEntityId: ExtUIContextType['globalState']['referencesByContentEntityId']
}): string[] => {
    const ancestorIds: string[] = []
    const visitedIds = new Set<string>([params.contentId])
    let currentContentId = params.contentId

    while (true) {
        const parentContentEntityId = getReplyParentContentEntityId({
            contentId: currentContentId,
            referencesByContentEntityId: params.referencesByContentEntityId,
        })
        if (
            parentContentEntityId == null ||
            visitedIds.has(parentContentEntityId)
        ) {
            break
        }

        ancestorIds.unshift(parentContentEntityId)
        visitedIds.add(parentContentEntityId)
        currentContentId = parentContentEntityId
    }

    return [...ancestorIds, params.contentId]
}

export interface SearchAnnotationResultLogicState {
    isEditingAnnotation: boolean
    saveAnnotationState: TaskState
    saveAnnotationError: string | null
}

export interface SearchAnnotationResultLogicDependencies {
    globalLogic: ExtUIContextType['globalLogic']
    globalState?: Pick<
        ExtUIContextType['globalState'],
        'contentEntities' | 'referencesByContentEntityId'
    >
    contentEntitiesById?: Record<string, ContentEntity>
    referencesByContentEntityId?: ExtUIContextType['globalState']['referencesByContentEntityId']
    annotationId: string
    editorId: string
    replyParentContentEntityId?: ContentEntity['id']
}

const isEmptyTrailingTextBlock = (node: JSONContent | undefined): boolean => {
    if (!node) {
        return false
    }

    if (node.type === 'paragraph' && !node.content?.length) {
        return true
    }

    if (!Array.isArray(node.content) || node.content.length === 0) {
        return false
    }

    return node.content.every(
        (child) =>
            child.type === 'text' &&
            (typeof child.text !== 'string' || child.text.trim().length === 0),
    )
}

const removeTrailingEmptyTextBlocks = (content: JSONContent): JSONContent => {
    if (!Array.isArray(content.content)) {
        return content
    }

    const nextContent = [...content.content]
    while (isEmptyTrailingTextBlock(nextContent[nextContent.length - 1])) {
        nextContent.pop()
    }

    if (nextContent.length === content.content.length) {
        return content
    }

    return {
        ...content,
        content: nextContent,
    }
}

type SearchAnnotationResultLogicDeps = Pick<
    SearchAnnotationResultLogicDependencies,
    'globalLogic'
> & {
    bgModules: Pick<ExtUIContextType['bgModules'], 'errorHandling'>
    initialInputs: Omit<SearchAnnotationResultLogicDependencies, 'globalLogic'>
}

export class SearchAnnotationResultLogic extends Logic<
    SearchAnnotationResultLogicDeps,
    SearchAnnotationResultLogicState
> {
    private pendingSave: Promise<void> = Promise.resolve()

    constructor(deps: SearchAnnotationResultLogicDeps) {
        super({
            deps,
            initialState: {
                isEditingAnnotation: false,
                saveAnnotationState: 'pristine',
                saveAnnotationError: null,
            },
        })
    }

    startEditingAnnotation = () => {
        this.deps.globalLogic.setActiveEditorId(this.currentInputs.editorId)
        this.setState({ isEditingAnnotation: true })
    }

    cancelEditingAnnotation = () => {
        this.setState({ isEditingAnnotation: false })
    }

    saveEditedAnnotation = async (
        content: JSONContent,
        options?: { saveAsPrivate?: boolean },
    ) => {
        const inputs = this.currentInputs
        // Runs at once, so the editor closes while an earlier save is still open.
        const preparedSave = (async () => {
            const contentEntitiesById =
                inputs.contentEntitiesById ??
                inputs.globalState?.contentEntities ??
                {}
            const referencesByContentEntityId =
                inputs.referencesByContentEntityId ??
                inputs.globalState?.referencesByContentEntityId ??
                {}
            const annotationEntity = contentEntitiesById[inputs.annotationId]
            if (annotationEntity?.type !== 'annotation') {
                throw new Error('Annotation not found in cache')
            }

            const replyParentContentEntityId =
                inputs.replyParentContentEntityId ??
                getReplyParentContentEntityId({
                    contentId: annotationEntity.id,
                    referencesByContentEntityId,
                })
            const targetContentId =
                replyParentContentEntityId ??
                resolveAnnotationEditTargetId({
                    annotation: annotationEntity,
                    contentEntities: contentEntitiesById,
                    referencesByContentEntityId,
                })
            if (!targetContentId) {
                throw new Error('Referenced content for annotation not found')
            }

            const cleanedContent = removeTrailingEmptyTextBlocks(content)
            const annotationId = inputs.annotationId
            const saveOptions =
                replyParentContentEntityId != null ||
                options?.saveAsPrivate === true
                    ? {
                          ...(replyParentContentEntityId != null
                              ? { skipAutoSourceReference: true }
                              : {}),
                          ...(options?.saveAsPrivate === true
                              ? { private: true }
                              : {}),
                      }
                    : undefined
            this.setState({ isEditingAnnotation: false })
            return () =>
                this.deps.globalLogic.saveNoteToPage(
                    cleanedContent,
                    targetContentId,
                    annotationId,
                    true,
                    saveOptions,
                )
        })()
        // The queued save below reports a failed preparation.
        preparedSave.catch(() => undefined)
        const runSave = async () => {
            try {
                const saveNote = await preparedSave
                await saveNote()
            } catch (error) {
                this.deps.bgModules.errorHandling.events.emitDetached({
                    type: 'captureError',
                    error,
                    options: {
                        context: 'search-results:save-annotation',
                        errorClass: 'red',
                    },
                })
                throw error
            }
        }
        const save = this.pendingSave.then(async () => {
            const write = runSave()
            await this.executeTask('saveAnnotation', () => write)
            // Wait for the reported write even if the task skips it after cleanup.
            await write.catch(() => undefined)
        })
        this.pendingSave = save
        await save
    }
}
