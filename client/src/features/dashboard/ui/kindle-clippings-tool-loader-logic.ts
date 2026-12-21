import { Logic } from '@app/common/features/core/logic/logic'
import type { TaskState } from '@app/common/features/core/logic/logic'
import type { ExtUIContextType } from '@/ui-scripts/types'
import type { KindleClippingsToolModule } from '@/ui-scripts/ui-capabilities'

interface KindleClippingsToolLoaderLogicState {
    tool: KindleClippingsToolModule | null
    loadState: TaskState
    loadError: string | null
}

/** Loads the Kindle clippings tool logic when the import overlay opens. */
export class KindleClippingsToolLoaderLogic extends Logic<
    { initialInputs: { uiContext: ExtUIContextType } },
    KindleClippingsToolLoaderLogicState
> {
    constructor(deps: { initialInputs: { uiContext: ExtUIContextType } }) {
        super({
            deps,
            initialState: {
                tool: null,
                loadState: 'pristine',
                loadError: null,
            },
        })
    }

    protected async onInitialize(): Promise<void> {
        const { uiContext } = this.currentInputs
        await this.executeTask('load', async () => {
            try {
                const tool =
                    await uiContext.uiCapabilities.kindleClippingsTool.load()
                if (this.signal.aborted) return
                this.setState({ tool })
            } catch (error) {
                uiContext.bgModules.errorHandling.events.emitDetached({
                    type: 'captureError',
                    error,
                    options: {
                        context: 'Failed to load the Kindle clippings import',
                        errorClass: 'yellow',
                    },
                })
                throw error
            }
        })
    }
}
