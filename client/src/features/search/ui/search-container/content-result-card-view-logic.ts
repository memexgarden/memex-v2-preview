import type { SearchAnnotationResultLogic } from './annotation-result-logic'
import { Logic, type TaskState } from '@app/common/features/core/logic/logic'
import type { EditorConfirmEditOptions } from '@/features/dashboard/editor-command-types'
import type { MemexEditorRef } from '@/features/editor/ui'
import type { ExtUIContextType } from '@/ui-scripts/types'

type SearchContentResultCardViewInputs = {
    contentEntityId: string
    isAnnotation: boolean
    isInitialEditTarget: boolean
    initialEditKey: string | number | null
    canEditAnnotation: boolean
    isEditingAnnotation: boolean
}

type SearchContentResultCardViewDependencies = {
    annotationLogic: Pick<
        SearchAnnotationResultLogic,
        'startEditingAnnotation' | 'saveEditedAnnotation'
    >
    bgModules: Pick<ExtUIContextType['bgModules'], 'errorHandling'>
    initialInputs: SearchContentResultCardViewInputs
}

/** Starts annotation edits of a search result card and keeps it expanded after a save. */
export class SearchContentResultCardViewLogic extends Logic<
    SearchContentResultCardViewDependencies,
    {
        shouldKeepSavedAnnotationExpanded: boolean
        focusAnnotationEditorState: TaskState
        focusAnnotationEditorError: string | null
    }
> {
    private handledInitialEditKey: string | number | null = null
    private shouldFocusAnnotationEditorAtEnd = false

    constructor(deps: SearchContentResultCardViewDependencies) {
        super({
            deps,
            initialState: {
                shouldKeepSavedAnnotationExpanded: false,
                focusAnnotationEditorState: 'pristine',
                focusAnnotationEditorError: null,
            },
        })
    }

    protected async onInitialize(): Promise<void> {
        this.startInitialEdit()
    }

    protected onInputsChange(
        previous: SearchContentResultCardViewInputs,
    ): void {
        this.startInitialEdit()
        const inputs = this.currentInputs
        if (
            (previous.contentEntityId !== inputs.contentEntityId ||
                previous.isInitialEditTarget !== inputs.isInitialEditTarget) &&
            !inputs.isInitialEditTarget
        ) {
            this.setShouldKeepSavedAnnotationExpanded(false)
        }
    }

    /** Opens the editor once for the edit a parent requested for this card. */
    private startInitialEdit(): void {
        const inputs = this.currentInputs
        if (
            inputs.initialEditKey == null ||
            this.handledInitialEditKey === inputs.initialEditKey ||
            !inputs.canEditAnnotation ||
            inputs.isEditingAnnotation
        ) {
            return
        }
        this.handledInitialEditKey = inputs.initialEditKey
        this.setShouldKeepSavedAnnotationExpanded(false)
        this.startEditingAnnotation()
    }

    startEditingAnnotation = (): void => {
        if (!this.currentInputs.isAnnotation) {
            return
        }
        this.shouldFocusAnnotationEditorAtEnd = true
        this.deps.annotationLogic.startEditingAnnotation()
    }

    setAnnotationEditorRef = (params: {
        editor: MemexEditorRef | null
        editorRef: { current: MemexEditorRef | null }
    }): void => {
        const { editor, editorRef } = params
        editorRef.current = editor
        if (editor == null || !this.shouldFocusAnnotationEditorAtEnd) {
            return
        }

        this.shouldFocusAnnotationEditorAtEnd = false
        const signal = this.signal
        void this.executeTask('focusAnnotationEditor', async () => {
            try {
                await editor.waitUntilReady()
                if (signal.aborted || editorRef.current !== editor) {
                    return
                }
                editor.focusEndWithoutHostScroll(true)
            } catch (error) {
                if (signal.aborted || editorRef.current !== editor) {
                    return
                }
                this.deps.bgModules.errorHandling.events.emitDetached({
                    type: 'captureError',
                    error,
                    options: {
                        context: 'search-results:focus-annotation-editor',
                        errorClass: 'yellow',
                    },
                })
                throw error
            }
        })
    }

    setShouldKeepSavedAnnotationExpanded = (
        shouldKeepSavedAnnotationExpanded: boolean,
    ): void => this.setState({ shouldKeepSavedAnnotationExpanded })

    /** Saves the open annotation editor and keeps the saved card expanded. */
    saveEditedAnnotation = async (
        editor: MemexEditorRef | null,
        options?: EditorConfirmEditOptions,
    ): Promise<void> => {
        if (!this.currentInputs.isAnnotation) {
            return
        }
        const content = editor?.getEditorJSONState()
        if (!editor || !content || editor.isEmpty()) {
            return
        }
        editor.confirmEdit()
        this.setShouldKeepSavedAnnotationExpanded(true)
        await this.deps.annotationLogic.saveEditedAnnotation(content, {
            saveAsPrivate: options?.saveAsPrivate,
        })
    }
}
