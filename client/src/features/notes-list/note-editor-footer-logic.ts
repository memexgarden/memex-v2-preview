import { Logic } from '@app/common/features/core/logic/logic'

export class NoteEditorFooterLogic extends Logic<
    Record<string, never>,
    { addTagButtonElement: HTMLButtonElement | null }
> {
    readonly addContextButtonRef = {
        current: null as HTMLButtonElement | null,
    }

    constructor(deps: Record<string, never>) {
        super({
            deps,
            initialState: { addTagButtonElement: null },
        })
    }

    setAddTagButtonElement = (
        addTagButtonElement: HTMLButtonElement | null,
    ): void => {
        if (this.state.addTagButtonElement !== addTagButtonElement) {
            this.setState({ addTagButtonElement })
        }
    }
}
