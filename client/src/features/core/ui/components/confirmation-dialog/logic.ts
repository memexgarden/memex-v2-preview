import { Logic } from '@app/common/features/core/logic/logic'

export interface ConfirmationRequest {
    title?: string
    truncateTitle?: boolean
    description: string
    confirmLabel?: string
}

export interface ConfirmationDialogState {
    request: ConfirmationRequest | null
}

export class ConfirmationDialogLogic extends Logic<
    Record<string, never>,
    ConfirmationDialogState
> {
    private resolveRequest?: (confirmed: boolean) => void
    private mountedDialogs = 0

    constructor(deps: Record<string, never>) {
        super({ deps, initialState: { request: null } })
    }

    request = (
        requestOrDescription: ConfirmationRequest | string,
    ): Promise<boolean> => {
        if (import.meta.env.DEV && this.mountedDialogs !== 1) {
            throw new Error(
                'ConfirmationDialogLogic.request requires exactly one mounted ConfirmationDialog',
            )
        }
        this.cancel()
        return new Promise((resolve) => {
            this.resolveRequest = resolve
            this.setState({
                request:
                    typeof requestOrDescription === 'string'
                        ? { description: requestOrDescription }
                        : requestOrDescription,
            })
        })
    }

    confirm = () => this.finish(true)
    cancel = () => this.finish(false)

    mountDialog = (): (() => void) => {
        this.mountedDialogs++
        return () => {
            this.mountedDialogs--
            this.cancel()
        }
    }

    protected async onCleanup(): Promise<void> {
        this.cancel()
    }

    private finish(confirmed: boolean): void {
        const resolve = this.resolveRequest
        this.resolveRequest = undefined
        this.setState({ request: null })
        resolve?.(confirmed)
    }
}
