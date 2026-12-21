import type { LoggerServiceInterface } from '@app/common/features/core/services/types'
import { Logic } from '@app/common/features/core/logic/logic'
import type { TaskState } from '@app/common/features/core/logic/logic'
import { toastManager } from '@/features/core/ui/coss/toast'
import type { ExtDependencies } from '@/types'
import type { EditorCopyFormat } from '../serialization'

type StopPropagationEvent = {
    stopPropagation: () => void
}

const COPIED_RESET_DELAY_MS = 2_000

export interface EditorCopyLogicProps {
    onCopy: (format: EditorCopyFormat) => void | Promise<void>
}

interface EditorCopyLogicState {
    isOpen: boolean
    copyState: TaskState
    copyError: string | null
    isCopied: boolean
    buttonElement: HTMLDivElement | null
}

type EditorCopyLogicDependencies = {
    initialInputs: EditorCopyLogicProps
    errorHandling: ExtDependencies['bgModules']['errorHandling']
    services: { logger: LoggerServiceInterface }
}

export class EditorCopyLogic extends Logic<
    EditorCopyLogicDependencies,
    EditorCopyLogicState
> {
    private copiedResetTimeoutId: ReturnType<typeof setTimeout> | null = null

    constructor(deps: EditorCopyLogicDependencies) {
        super({
            deps,
            initialState: {
                isOpen: false,
                copyState: 'pristine',
                copyError: null,
                isCopied: false,
                buttonElement: null,
            },
        })
    }

    setButtonElement = (element: HTMLDivElement | null): void => {
        this.setState({ buttonElement: element })
    }

    stopPropagation = (event: StopPropagationEvent): void => {
        event.stopPropagation()
    }

    openMenu = (event: StopPropagationEvent): void => {
        event.stopPropagation()
        this.clearCopiedResetTimeout()
        this.setState({ isCopied: false, isOpen: true })
    }

    closeMenu = (): void => this.setState({ isOpen: false })

    handleMenuItemClick = (
        event: StopPropagationEvent,
        format: EditorCopyFormat,
    ): void => {
        event.stopPropagation()
        void this.copy(format)
    }

    protected async onCleanup(): Promise<void> {
        this.clearCopiedResetTimeout()
    }

    private async copy(format: EditorCopyFormat): Promise<void> {
        await this.executeTask('copy', async () => {
            this.setState({ isOpen: false, isCopied: false })
            try {
                await this.currentInputs.onCopy(format)
                if (!this.signal.aborted) {
                    this.markCopied()
                }
            } catch (error) {
                this.deps.errorHandling.events.emitDetached({
                    type: 'captureError',
                    error,
                    options: {
                        context: 'editor-copy:copy',
                        errorClass: 'yellow',
                    },
                })
                if (!this.signal.aborted) {
                    toastManager.add({
                        type: 'error',
                        title: 'Could not copy editor content',
                    })
                }
                this.deps.services.logger.error(
                    'Failed to copy editor content',
                    { error },
                )
                throw error
            }
        })
    }

    private markCopied(): void {
        this.clearCopiedResetTimeout()
        this.setState({ isCopied: true })
        this.copiedResetTimeoutId = setTimeout(() => {
            this.setState({ isCopied: false })
            this.copiedResetTimeoutId = null
        }, COPIED_RESET_DELAY_MS)
    }

    private clearCopiedResetTimeout(): void {
        if (this.copiedResetTimeoutId == null) {
            return
        }
        clearTimeout(this.copiedResetTimeoutId)
        this.copiedResetTimeoutId = null
    }
}
