import { Effect } from 'effect'
import { Logic } from '@app/common/features/core/logic/logic'
import type { TaskState } from '@app/common/features/core/logic/logic'
import type { ErrorHandlingServiceInterface } from '@/features/error-handling/services/types'
import type { ErrorHandlingBackgroundRemoteInterface } from '@/features/error-handling/background/types'
import { reportLazyLoadErrorOnce, type LazyUIModule } from './lazy-ui-modules'

interface LazyUIModuleInputs<Module> {
    lazyModule: LazyUIModule<Module>
    errorHandling?:
        | ErrorHandlingBackgroundRemoteInterface
        | Pick<ErrorHandlingServiceInterface, 'captureError'>
    errorContext: string
}

interface LazyUIModuleState<Module> {
    module: Module | null
    loadState: TaskState
    loadError: string | null
}

/** Loads a lazy UI module on first mount; a loaded one is there at once. */
export class LazyUIModuleLogic<Module> extends Logic<
    { initialInputs: LazyUIModuleInputs<Module> },
    LazyUIModuleState<Module>
> {
    constructor(deps: { initialInputs: LazyUIModuleInputs<Module> }) {
        super({
            deps,
            initialState: {
                module: deps.initialInputs.lazyModule.getLoaded(),
                loadState: 'pristine',
                loadError: null,
            },
        })
    }

    protected async onInitialize(): Promise<void> {
        await this.loadModule()
    }

    retry = (): void => {
        void this.loadModule()
    }

    private async loadModule(): Promise<void> {
        if (this.state.module != null) {
            return
        }
        const { lazyModule, errorHandling, errorContext } = this.currentInputs
        await this.executeTask('load', () =>
            Effect.gen({ self: this }, function* () {
                const module = yield* Effect.tryPromise({
                    try: () => lazyModule.load(),
                    catch: (error) => error,
                })
                if (this.signal.aborted) return
                this.setState({ module })
            }).pipe(
                Effect.tapError((error) =>
                    Effect.sync(() =>
                        reportLazyLoadErrorOnce(error, (cause) => {
                            const options = {
                                context: errorContext,
                                errorClass: 'yellow' as const,
                            }
                            if (errorHandling && 'events' in errorHandling) {
                                errorHandling.events.emitDetached({
                                    type: 'captureError',
                                    error: cause,
                                    options,
                                })
                            } else {
                                errorHandling?.captureError(cause, options)
                            }
                        }),
                    ),
                ),
            ),
        )
    }
}
