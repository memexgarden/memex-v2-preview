import { Logic } from '@app/common/features/core/logic/logic'
import type { TaskState } from '@app/common/features/core/logic/logic'
import type { ExtUIContextType } from '@/ui-scripts/types'
import type { BaseGlobalUILogicType } from '@/ui-scripts/types'
import {
    getFeaturebaseHelpUrl,
    hasFeaturebaseJwtToken,
} from '@/utils/featurebase-url'
import { toastManager } from '@/features/core/ui/coss/toast'

// A toast shows a few lines at most; the full error is in the error system.
const MAX_TOAST_MESSAGE_LENGTH = 240

function capToastMessage(message: string): string {
    return message.length > MAX_TOAST_MESSAGE_LENGTH
        ? `${message.slice(0, MAX_TOAST_MESSAGE_LENGTH - 1).trimEnd()}…`
        : message
}

export interface ErrorBoxLogicState {
    errors: Array<{ id: string; message: string }>
    openHelpDeskState: TaskState
    openHelpDeskError: string | null
}

export interface ErrorBoxLogicDependencies extends ExtUIContextType<BaseGlobalUILogicType> {}

type ErrorBoxLogicInputs = Omit<
    ErrorBoxLogicDependencies,
    | 'services'
    | 'globalLogic'
    | 'bgModules'
    | 'storage'
    | 'globalState'
    | 'events'
> & {
    /** Replaces the help desk, which needs the user's account. */
    onOpenHelpDesk?: () => void
    readHelpDeskToken: () => string | null | undefined
}

export class ErrorBoxLogic extends Logic<
    Pick<
        ErrorBoxLogicDependencies,
        'services' | 'bgModules' | 'storage' | 'events'
    > & {
        initialInputs: ErrorBoxLogicInputs
    },
    ErrorBoxLogicState
> {
    private keyboardListenerCleanup: (() => void) | null = null

    constructor(
        deps: Pick<
            ErrorBoxLogicDependencies,
            'services' | 'bgModules' | 'storage' | 'events'
        > & {
            initialInputs: ErrorBoxLogicInputs
        },
    ) {
        super({
            deps,
            initialState: {
                errors: [],
                openHelpDeskState: 'pristine',
                openHelpDeskError: null,
            },
        })
    }

    protected async onInitialize() {
        this.listen(this.deps.events, (event) => {
            if (event.type === 'clearErrors') {
                this.removeAllErrors()
                return
            }

            if (event.type === 'showError' && event.errorCategory === 'red') {
                const trimmedMessage = event.message.trim()
                if (!trimmedMessage) {
                    return
                }
                if (
                    this.state.errors.some(
                        (error) => error.message === trimmedMessage,
                    )
                ) {
                    return
                }

                const id = Date.now().toString() + Math.random()
                this.setState({
                    errors: [
                        ...this.state.errors,
                        { id, message: trimmedMessage },
                    ],
                })
                toastManager.add({
                    id,
                    type: 'error',
                    title: capToastMessage(trimmedMessage),
                    actionProps: {
                        children: 'Chat with Support',
                        onClick: () => void this.openHelpDesk(),
                    },
                    onClose: () => this.forgetError(id),
                })
            }
        })

        this.addKeyboardListeners()
    }

    private forgetError = (id: string) => {
        this.setState({
            errors: this.state.errors.filter((error) => error.id !== id),
        })
    }

    removeAllErrors = () => {
        for (const error of this.state.errors) toastManager.close(error.id)
        this.setState({ errors: [] })
    }

    openHelpDesk = async () => {
        if (this.currentInputs.onOpenHelpDesk) {
            this.currentInputs.onOpenHelpDesk()
            return
        }
        const signal = this.signal
        const openHelpDesk = (async () => {
            const globalJwtToken = this.currentInputs.readHelpDeskToken()
            const jwtToken = hasFeaturebaseJwtToken(globalJwtToken)
                ? globalJwtToken
                : (await this.deps.bgModules.auth.refreshCurrentUser(false))
                      ?.featurebaseJwtToken

            if (signal.aborted) {
                return
            }
            window.open(
                getFeaturebaseHelpUrl({
                    jwtToken,
                }),
            )
        })()
        await this.executeTask('openHelpDesk', async () => {
            await openHelpDesk
        })
        await openHelpDesk
    }

    private handleKeyDown = (event: KeyboardEvent) => {
        if (
            this.state.errors.length > 0 &&
            (event.key === 'Escape' || event.key === 'Enter')
        ) {
            event.preventDefault()
            event.stopPropagation()
            this.removeAllErrors()
        }
    }

    private addKeyboardListeners() {
        if (this.keyboardListenerCleanup) {
            return
        }

        document.addEventListener('keydown', this.handleKeyDown, {
            capture: true,
            signal: this.signal,
        })
        this.keyboardListenerCleanup = () => {
            document.removeEventListener('keydown', this.handleKeyDown, true)
            this.keyboardListenerCleanup = null
        }
        this.registerCleanup(this.keyboardListenerCleanup)
    }
}
