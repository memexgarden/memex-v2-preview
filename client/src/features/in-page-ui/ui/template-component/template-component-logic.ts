import { Logic } from '@app/common/features/core/logic/logic'
import { type TaskState } from '@app/common/features/core/logic/logic'
import type { ExtUIContextType } from '@/ui-scripts/types'

export interface TemplateComponentLogicState {
    reply: string
    message: string
    messageSendState: TaskState
}

export interface TemplateComponentLogicDependencies extends ExtUIContextType {
    sendMessageButtonResetTimeout?: number
    sayHelloFakeTimeout?: number
}

export class TemplateComponentLogic extends Logic<
    Pick<
        TemplateComponentLogicDependencies,
        'services' | 'globalLogic' | 'bgModules' | 'storage'
    > & {
        initialInputs: Omit<
            TemplateComponentLogicDependencies,
            'services' | 'globalLogic' | 'bgModules' | 'storage' | 'globalState'
        >
    },
    TemplateComponentLogicState
> {
    constructor(
        deps: Pick<
            TemplateComponentLogicDependencies,
            'services' | 'globalLogic' | 'bgModules' | 'storage'
        > & {
            initialInputs: Omit<
                TemplateComponentLogicDependencies,
                | 'services'
                | 'globalLogic'
                | 'bgModules'
                | 'storage'
                | 'globalState'
            >
        },
    ) {
        super({
            deps,
            initialState: {
                reply: '',
                message: '',
                messageSendState: 'pristine',
            },
        })
    }

    setMessage = (message: string) => {
        this.setState({ message })
    }
}
