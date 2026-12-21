import { Logic } from '@app/common/features/core/logic/logic'
import type { SavedPageContext } from '../../../background/saved-page'
import type { LinkSaveQueueSnapshot } from '../../../background/save-queue'

export interface SavedPagePresentation {
    visible: boolean
    screenId?: string
    onPresented(): void
    processingRequestId?: string
    saveError?: string
    saveQueue: LinkSaveQueueSnapshot
    onRetryQueuedSave(id: string): Promise<void>
    onResumeQueue(): void
    readerReady: boolean
    readerError?: string
    canAnnotate: boolean
    getContext(): Promise<SavedPageContext>
    onBack(): void
    onAnnotate(): void
    onRetrySave(): void
}

export interface SavedPageHostState {
    presentation: SavedPagePresentation | null
    hasRequestedPresentation: boolean
}

export class SavedPageHostLogic extends Logic<object, SavedPageHostState> {
    private presentationOwner: string | null = null

    readonly remoteInterface = {
        present: this.present.bind(this),
        release: this.release.bind(this),
        onPresented: async () => {
            // A paint notification can arrive after the share was closed.
            if (this.state.presentation?.visible) {
                this.state.presentation.onPresented()
            }
        },
        onBack: async () => this.activePresentation.onBack(),
        onAnnotate: async () => this.activePresentation.onAnnotate(),
        onRetrySave: async () => this.activePresentation.onRetrySave(),
        onRetryQueuedSave: async (id: string) =>
            this.activePresentation.onRetryQueuedSave(id),
        onResumeQueue: async () => this.activePresentation.onResumeQueue(),
        getContext: async () => this.activePresentation.getContext(),
    }

    constructor(deps: object) {
        super({
            deps,
            initialState: {
                presentation: null,
                hasRequestedPresentation: false,
            },
        })
    }

    private get activePresentation(): SavedPagePresentation {
        if (!this.state.presentation) {
            throw new Error('The saved screen has no active presentation.')
        }
        return this.state.presentation
    }

    private present(owner: string, presentation: SavedPagePresentation) {
        this.presentationOwner = owner
        const current = this.state.presentation
        if (
            !this.state.hasRequestedPresentation &&
            presentation.visible !== true
        ) {
            return
        }
        if (current) {
            const keys = Object.keys(
                presentation,
            ) as (keyof SavedPagePresentation)[]
            if (
                keys.length === Object.keys(current).length &&
                keys.every(
                    (key) =>
                        Object.hasOwn(current, key) &&
                        Object.is(current[key], presentation[key]),
                )
            ) {
                return
            }
        }
        this.setState({ presentation, hasRequestedPresentation: true })
    }

    private release(owner: string) {
        if (this.presentationOwner !== owner) return
        this.presentationOwner = null
        if (this.state.presentation) this.setState({ presentation: null })
    }
}
