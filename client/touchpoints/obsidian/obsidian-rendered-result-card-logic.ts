import { Logic } from '@app/common/features/core/logic/logic'
import type { ObsidianExternalUrlServiceInterface } from '@/features/obsidian/services/types'

export interface ObsidianRenderedResultCardInputs {
    url: string | null
    notesTargetContentId: string
    notesTargetTitle: string
    onOpenNotes: (params: {
        contentEntityId: string
        title: string
    }) => Promise<void>
}

/** The parts of a React mouse event that a card click uses. */
interface CardClickEvent {
    shiftKey: boolean
    stopPropagation(): void
    nativeEvent: { stopImmediatePropagation(): void }
}

type ObsidianRenderedResultCardDeps = {
    externalUrls: ObsidianExternalUrlServiceInterface
    initialInputs: ObsidianRenderedResultCardInputs
}

export class ObsidianRenderedResultCardLogic extends Logic<
    ObsidianRenderedResultCardDeps,
    Record<string, never>
> {
    constructor(deps: ObsidianRenderedResultCardDeps) {
        super({ deps, initialState: {} })
    }

    handleCardClick = (event?: CardClickEvent): void => {
        event?.stopPropagation()
        event?.nativeEvent.stopImmediatePropagation()
        if (event?.shiftKey) {
            void this.openNotes()
            return
        }

        this.openOriginal()
    }

    private openOriginal(): void {
        const { url } = this.currentInputs
        if (!url) {
            return
        }

        this.deps.externalUrls.openWithAnchor(url)
    }

    private async openNotes(): Promise<void> {
        const { notesTargetContentId, notesTargetTitle, onOpenNotes } =
            this.currentInputs
        await onOpenNotes({
            contentEntityId: notesTargetContentId,
            title: notesTargetTitle,
        })
    }
}
