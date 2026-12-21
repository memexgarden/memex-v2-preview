import { Logic } from '@app/common/features/core/logic/logic'
import type { OptionsContextType } from '@/options-script/types'
import type { UserDoc } from '@app/common/features/users/types'
import type { TaskState } from '@app/common/features/core/logic/logic'

export interface HelpPageLogicState {
    loadState: TaskState
    loadError: string | null
    iframeLoaded: boolean
    user: UserDoc | null
}

export interface HelpPageLogicDependencies extends OptionsContextType {}

export class HelpPageLogic extends Logic<
    Pick<
        HelpPageLogicDependencies,
        'services' | 'globalLogic' | 'bgModules' | 'storage'
    >,
    HelpPageLogicState
> {
    constructor(
        deps: Pick<
            HelpPageLogicDependencies,
            'services' | 'globalLogic' | 'bgModules' | 'storage'
        >,
    ) {
        super({
            deps,
            initialState: {
                loadState: 'pristine',
                loadError: null,
                iframeLoaded: false,
                user: null,
            },
        })
    }

    protected async onInitialize() {
        await this.executeTask('load', async () => {
            try {
                const user = await this.deps.bgModules.auth.getCurrentUser()
                if (this.signal.aborted) return
                this.setState({ user })
            } catch (error) {
                this.deps.bgModules.errorHandling.events.emitDetached({
                    type: 'captureError',
                    error,
                    options: {
                        context: 'help-page:load-user',
                        errorClass: 'yellow',
                    },
                })
                throw error
            }
        })
    }

    setIframeLoaded = () => {
        this.setState({ iframeLoaded: true })
    }
}
