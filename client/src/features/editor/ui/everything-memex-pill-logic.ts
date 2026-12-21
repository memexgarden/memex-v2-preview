import { Logic } from '@app/common/features/core/logic/logic'
import type { ReferenceNodeViewEditor } from '../reference-node-view'

export interface EverythingMemexPillLogicProps {
    editor: ReferenceNodeViewEditor
    deleteNode: () => void
}

export interface EverythingMemexPillLogicState {
    hovered: boolean
    showPopout: boolean
}

export class EverythingMemexPillLogic extends Logic<
    object & { initialInputs: EverythingMemexPillLogicProps },
    EverythingMemexPillLogicState
> {
    readonly iconRef = { current: null as HTMLDivElement | null }

    constructor(
        deps: object & { initialInputs: EverythingMemexPillLogicProps },
    ) {
        super({
            deps,
            initialState: { hovered: false, showPopout: false },
        })
    }

    handleMouseEnter = (): void => {
        this.setState({ hovered: true, showPopout: true })
    }

    handleMouseLeave = (): void => {
        this.setState({ hovered: false, showPopout: false })
    }

    handleRemove = (event: { stopPropagation: () => void }): void => {
        event.stopPropagation()
        this.currentInputs.deleteNode()
    }
}
