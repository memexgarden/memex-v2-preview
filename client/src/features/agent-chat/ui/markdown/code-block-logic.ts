import { Logic, type TaskState } from '@app/common/features/core/logic/logic'
import type { ExtUIContextType } from '@/ui-scripts/types'

type CodeBlockState = {
    copyState: TaskState
    copied: boolean
    copyError: string | null
}
type CodeBlockDependencies = Pick<
    ExtUIContextType,
    'bgModules' | 'services'
> & { initialInputs: { source: string } }

export class CodeBlockLogic extends Logic<
    CodeBlockDependencies,
    CodeBlockState
> {
    constructor(deps: CodeBlockDependencies) {
        super({
            deps,
            initialState: {
                copyState: 'pristine',
                copied: false,
                copyError: null,
            },
        })
    }

    async copy(): Promise<void> {
        this.setState({ copyError: null, copied: false })
        const signal = this.signal
        await this.executeTask('copy', async () => {
            try {
                await this.deps.services.clipboard.copyText(
                    this.currentInputs.source,
                )
                if (signal.aborted) return
                this.setState({ copied: true })
                const timeout = setTimeout(
                    () => this.setState({ copied: false }),
                    2000,
                )
                this.registerCleanup(() => clearTimeout(timeout))
            } catch (error) {
                this.deps.bgModules.errorHandling.events.emitDetached({
                    type: 'captureError',
                    error,
                    options: {
                        context: 'Copy chat code block',
                        errorClass: 'red',
                    },
                })
                if (signal.aborted) return
                this.setState({
                    copyError:
                        error instanceof Error ? error.message : String(error),
                })
                throw error
            }
        })
    }
}
