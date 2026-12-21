import { Logic } from '@app/common/features/core/logic/logic'
import type { JSONContent } from '@app/common/types/tiptap-json-content'
import type { MemexEditorRef } from '@/features/editor/ui'

export interface PromptTemplateComposerDependencies {
    editorId: string
    content?: JSONContent
    forwardedRef:
        | ((instance: MemexEditorRef | null) => void)
        | { current: MemexEditorRef | null }
        | null
        | undefined
    onContentChanged?: (content: JSONContent) => void
    onDraftContentChanged?: (content: JSONContent) => void
    onConfirm: () => void
    /** Loads the model lists when the picker opens. */
    onModelPickerOpen?: () => void
}

interface PromptTemplateComposerState {
    isModelDropdownOpen: boolean
    isInitialDisplayReady: boolean
    modelSelectorButtonElement: HTMLButtonElement | null
    addTagButtonElement: HTMLButtonElement | null
}

export type PromptTemplateComposerLogicIdentityDependencies = Record<
    never,
    never
>
export type PromptTemplateComposerLogicProps =
    PromptTemplateComposerDependencies

export class PromptTemplateComposerLogic extends Logic<
    PromptTemplateComposerLogicIdentityDependencies & {
        initialInputs: PromptTemplateComposerLogicProps
    },
    PromptTemplateComposerState
> {
    private inputs: PromptTemplateComposerLogicProps = this.deps.initialInputs

    readonly editorRef: { current: MemexEditorRef | null } = { current: null }
    readonly addContextButtonRef: { current: HTMLButtonElement | null } = {
        current: null,
    }
    private latestEditorContent: JSONContent | undefined

    constructor(
        deps: PromptTemplateComposerLogicIdentityDependencies & {
            initialInputs: PromptTemplateComposerLogicProps
        },
    ) {
        const props = deps.initialInputs
        super({
            deps,
            initialState: {
                isModelDropdownOpen: false,
                isInitialDisplayReady: false,
                modelSelectorButtonElement: null,
                addTagButtonElement: null,
            },
        })
        this.latestEditorContent = props.content
    }

    setModelSelectorButtonElement = (
        modelSelectorButtonElement: HTMLButtonElement | null,
    ) => this.setState({ modelSelectorButtonElement })

    setAddTagButtonElement = (addTagButtonElement: HTMLButtonElement | null) =>
        this.setState({ addTagButtonElement })

    protected onInputsChange(previous: PromptTemplateComposerLogicProps): void {
        if (previous.editorId === this.currentInputs.editorId) {
            this.latestEditorContent = this.currentInputs.content
            return
        }
        this.latestEditorContent = this.currentInputs.content
        this.setState({
            isModelDropdownOpen: false,
            isInitialDisplayReady: false,
        })
    }

    setEditorRef = (instance: MemexEditorRef | null) => {
        this.editorRef.current = instance
        const { forwardedRef } = this.currentInputs
        if (typeof forwardedRef === 'function') {
            forwardedRef(instance)
        } else if (forwardedRef != null) {
            forwardedRef.current = instance
        }
    }

    handleContentChanged = (content: JSONContent) => {
        this.latestEditorContent = content
        this.currentInputs.onDraftContentChanged?.(content)
    }

    handleConfirm = () => {
        if (this.latestEditorContent != null) {
            this.currentInputs.onContentChanged?.(this.latestEditorContent)
        }
        this.currentInputs.onConfirm()
    }

    setModelDropdownOpen = (isModelDropdownOpen: boolean) => {
        this.setState({ isModelDropdownOpen })
        if (isModelDropdownOpen) this.currentInputs.onModelPickerOpen?.()
    }

    setInitialDisplayReady = () =>
        this.setState({ isInitialDisplayReady: true })
}
