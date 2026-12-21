import { Logic, type TaskState } from '@app/common/features/core/logic/logic'
import type { ContentEntity } from '@app/common/features/page-interactions/types'
import type { OptionsContextType } from '@/options-script/types'

type NoteCardRouteDeps = {
    noteId: string
    publicToken?: string
    pageInteractions: OptionsContextType['bgModules']['pageInteractions']
    errorHandling: OptionsContextType['bgModules']['errorHandling']
    initialInputs: { cacheEntities: (entities: ContentEntity[]) => void }
}

export class NoteCardRouteLogic extends Logic<
    NoteCardRouteDeps,
    { loadState: TaskState; loadError: string | null; isUnavailable: boolean }
> {
    constructor(deps: NoteCardRouteDeps) {
        super({
            deps,
            initialState: {
                loadState: 'pristine',
                loadError: null,
                isUnavailable: false,
            },
        })
    }

    protected async onInitialize(): Promise<void> {
        await this.executeTask('load', async () => {
            try {
                const entities =
                    await this.deps.pageInteractions.getContentEntities({
                        contentIds: [this.deps.noteId],
                        publicNoteId: this.deps.noteId,
                        publicToken: this.deps.publicToken,
                    })
                if (this.signal.aborted) {
                    return
                }
                const isUnavailable = !entities.some(
                    (entity) => entity.type === 'annotation',
                )
                if (!isUnavailable) {
                    this.currentInputs.cacheEntities(entities)
                }
                this.setState({ isUnavailable })
            } catch (error) {
                this.deps.errorHandling.events.emitDetached({
                    type: 'captureError',
                    error,
                    options: {
                        context: 'web-app:note-load',
                        errorClass: 'red',
                    },
                })
                throw error
            }
        })
    }
}
