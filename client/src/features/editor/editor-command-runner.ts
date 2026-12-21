import type { LoggerServiceInterface } from '@app/common/features/core/services/types'
import type { ContentEntity } from '@app/common/features/page-interactions/types'
import type { ExtUIEvent } from '@/ui-scripts/types'
import type {
    EditorCommandPostAction,
    EditorCommandRequest,
    EditorConfirmEditOptions,
    EditorOperation,
} from '@/features/dashboard/types'
import { withLocalReferenceDisplayTitleFallback } from './reference-display-title'

export interface EditorCommandActions {
    addContentEntitiesToCache(entities: ContentEntity[]): void
    setActiveEditorId(editorId: string): void
}

type EditorCommandRunnerEditor = {
    focus: (force?: boolean) => void
    focusWithoutHostScroll: (force?: boolean) => void
    focusEndWithoutHostScroll: (force?: boolean) => void
    setContent: (content: EditorOperationDocumentContent) => void
    appendContent: (content: string) => void
    addMention: (mention: {
        contentId: string
        tagId?: string
        searchChunkContext?: string
    }) => void | Promise<void>
    clearContent: () => void
    confirmEdit: (options?: EditorConfirmEditOptions) => void
    isEmpty: () => boolean
}

type EditorOperationDocumentContent = Extract<
    EditorOperation,
    { type: 'setDocumentContent' }
>['content']

function cacheOperationContentEntity(
    actions: Pick<EditorCommandActions, 'addContentEntitiesToCache'>,
    operation: EditorOperation,
) {
    if (operation.type === 'insertReference' && operation.contentEntity) {
        actions.addContentEntitiesToCache([
            withLocalReferenceDisplayTitleFallback(operation.contentEntity),
        ])
    }

    if (
        operation.type === 'setDocumentContent' &&
        operation.contentEntities?.length
    ) {
        actions.addContentEntitiesToCache(
            operation.contentEntities.map((contentEntity) =>
                withLocalReferenceDisplayTitleFallback(contentEntity),
            ),
        )
    }
}

async function executePostAction(params: {
    postAction: EditorCommandPostAction
    editorId: string
    actions: EditorCommandActions
    events: {
        emit: (event: ExtUIEvent) => Promise<void>
    }
}) {
    if (params.postAction.type !== 'sendAgentChatMessage') {
        return
    }

    params.actions.setActiveEditorId(params.editorId)
    const event = {
        type: 'sendAgentChatMessage',
        bypassAuthGate: params.postAction.bypassAuthGate,
        bypassClientActionGate: params.postAction.bypassClientActionGate,
        providerRuntimeConnectionId:
            params.postAction.providerRuntimeConnectionId,
    } as const

    await params.events.emit(event)
}

export async function executeEditorCommandRequest(params: {
    logger: LoggerServiceInterface
    request: EditorCommandRequest
    editorId: string
    actions: EditorCommandActions
    editor: EditorCommandRunnerEditor
    events: {
        emit: (event: ExtUIEvent) => Promise<void>
    }
}): Promise<boolean> {
    if (params.request.requireEmpty === true && !params.editor.isEmpty()) {
        if (
            (
                globalThis as typeof globalThis & {
                    __MEMEX_DEBUG_ASK_AI?: boolean
                }
            ).__MEMEX_DEBUG_ASK_AI === true ||
            globalThis.localStorage?.getItem('__MEMEX_DEBUG_ASK_AI') === 'true'
        ) {
            params.logger.debug(
                '[AskAI][editor-command-runner] requireEmptyBlocked',
                {
                    editorId: params.editorId,
                    operationTypes: params.request.operations.map(
                        ({ type }) => type,
                    ),
                },
            )
        }
        return false
    }

    if (
        (
            globalThis as typeof globalThis & {
                __MEMEX_DEBUG_ASK_AI?: boolean
            }
        ).__MEMEX_DEBUG_ASK_AI === true ||
        globalThis.localStorage?.getItem('__MEMEX_DEBUG_ASK_AI') === 'true'
    ) {
        params.logger.debug('[AskAI][editor-command-runner] execute:start', {
            editorId: params.editorId,
            operationTypes: params.request.operations.map(({ type }) => type),
            isEditorEmptyBefore: params.editor.isEmpty(),
        })
    }

    params.actions.setActiveEditorId(params.editorId)

    for (const operation of params.request.operations) {
        cacheOperationContentEntity(params.actions, operation)

        if (operation.type === 'focus') {
            const mode = operation.mode ?? 'focusWithoutHostScroll'
            if (mode === 'focus') {
                params.editor.focus(operation.force)
            } else if (mode === 'focusEndWithoutHostScroll') {
                params.editor.focusEndWithoutHostScroll(operation.force)
            } else {
                params.editor.focusWithoutHostScroll(operation.force)
            }
            continue
        }

        if (operation.type === 'appendHtml') {
            params.editor.appendContent(operation.html)
            continue
        }

        if (operation.type === 'setDocumentContent') {
            params.editor.setContent(operation.content)
            continue
        }

        if (operation.type === 'insertReference') {
            await params.editor.addMention({
                contentId: operation.contentEntityId,
                tagId: operation.tagId,
                searchChunkContext: operation.searchChunkContext,
            })
            continue
        }

        if (operation.type === 'clearContent') {
            params.editor.clearContent()
            continue
        }

        params.editor.confirmEdit(operation.options)
    }

    if (params.request.postAction) {
        await executePostAction({
            postAction: params.request.postAction,
            editorId: params.editorId,
            actions: params.actions,
            events: params.events,
        })
    }

    return true
}
