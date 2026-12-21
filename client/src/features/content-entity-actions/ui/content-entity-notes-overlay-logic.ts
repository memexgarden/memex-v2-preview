import { Logic } from '@app/common/features/core/logic/logic'

import type { NotesListSourceContext } from '@/features/notes-list/types'

export interface ContentEntityNotesOverlayLogicDependencies {
    contentEntityId: string
    onNavigateBack?: () => void
    onOpenNestedNotes?: (
        contentEntityId: string,
        sourceContext?: NotesListSourceContext,
    ) => void
    onSourceContextChange?: (sourceContext?: NotesListSourceContext) => void
}

export interface ContentEntityNotesOverlayLogicState {
    localNestedStack: string[]
    localNestedSourceContexts: Record<string, NotesListSourceContext>
}

export class ContentEntityNotesOverlayLogic extends Logic<
    object & { initialInputs: ContentEntityNotesOverlayLogicDependencies },
    ContentEntityNotesOverlayLogicState
> {
    constructor(
        deps: object & {
            initialInputs: ContentEntityNotesOverlayLogicDependencies
        },
    ) {
        super({
            deps,
            initialState: {
                localNestedStack: [],
                localNestedSourceContexts: {},
            },
        })
    }

    protected onInputsChange(
        previous: ContentEntityNotesOverlayLogicDependencies,
    ): void {
        if (previous.contentEntityId !== this.currentInputs.contentEntityId) {
            this.resetNestedNotes()
        }
    }

    private resetNestedNotes(): void {
        this.setState({ localNestedStack: [], localNestedSourceContexts: {} })
    }

    get hasLocalNestedNotes(): boolean {
        return (
            this.currentInputs.onOpenNestedNotes == null &&
            this.state.localNestedStack.length > 0
        )
    }

    get displayedContentEntityId(): string {
        return this.hasLocalNestedNotes
            ? (this.state.localNestedStack[
                  this.state.localNestedStack.length - 1
              ] as string)
            : this.currentInputs.contentEntityId
    }

    openNestedNotes = (
        contentEntityId: string,
        sourceContext?: NotesListSourceContext,
    ): void => {
        if (this.currentInputs.onOpenNestedNotes != null) {
            this.currentInputs.onOpenNestedNotes(contentEntityId, sourceContext)
            return
        }

        const localNestedStack =
            this.state.localNestedStack[
                this.state.localNestedStack.length - 1
            ] === contentEntityId
                ? this.state.localNestedStack
                : [...this.state.localNestedStack, contentEntityId]
        const localNestedSourceContexts = sourceContext
            ? {
                  ...this.state.localNestedSourceContexts,
                  [contentEntityId]: sourceContext,
              }
            : this.state.localNestedSourceContexts

        this.setState({ localNestedStack, localNestedSourceContexts })
    }

    navigateBack = (): void => {
        if (this.hasLocalNestedNotes) {
            this.setState({
                localNestedStack: this.state.localNestedStack.slice(0, -1),
            })
            return
        }

        this.currentInputs.onNavigateBack?.()
    }

    handleSourceContextChange = (
        sourceContext?: NotesListSourceContext,
    ): void => {
        if (!this.hasLocalNestedNotes) {
            this.currentInputs.onSourceContextChange?.(sourceContext)
            return
        }

        const localNestedSourceContexts = {
            ...this.state.localNestedSourceContexts,
        }
        if (sourceContext == null) {
            delete localNestedSourceContexts[this.displayedContentEntityId]
        } else {
            localNestedSourceContexts[this.displayedContentEntityId] =
                sourceContext
        }
        this.setState({ localNestedSourceContexts })
    }
}
