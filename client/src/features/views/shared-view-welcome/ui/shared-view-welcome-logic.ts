import { Effect } from 'effect'
import { Logic } from '@app/common/features/core/logic/logic'
import type { TaskState } from '@app/common/features/core/logic/logic'
import type { ExtUIContextType } from '@/ui-scripts/types'
import type {
    GetViewOutput,
    JoinViewInput,
} from '@app/common/features/views/types'

export interface SharedViewWelcomeState {
    loadState: TaskState
    loadError: string | null
    joinState: TaskState
    joinError: string | null
    viewOutput: GetViewOutput | null
    joinedViewId: string | null
}

export interface SharedViewWelcomeLogicDeps {
    bgModules: ExtUIContextType['bgModules']
    token: string
}

export interface SharedViewWelcomeInputs {
    onNotViewToken: () => void
}

function normalizeErrorMessage(error: unknown): string {
    return error instanceof Error ? error.message : 'Something went wrong'
}

function getJoinedDashboardViewUrl(viewId: string): string {
    const searchParams = new URLSearchParams()
    searchParams.set('viewId', viewId)

    return `/dashboard?${searchParams.toString()}`
}

export class SharedViewWelcomeLogic extends Logic<
    SharedViewWelcomeLogicDeps & { initialInputs: SharedViewWelcomeInputs },
    SharedViewWelcomeState
> {
    constructor(
        deps: SharedViewWelcomeLogicDeps & {
            initialInputs: SharedViewWelcomeInputs
        },
    ) {
        super({
            deps,
            initialState: {
                loadState: 'pristine',
                loadError: null,
                joinState: 'pristine',
                joinError: null,
                viewOutput: null,
                joinedViewId: null,
            },
        })
    }

    protected async onInitialize(): Promise<void> {
        const signal = this.signal
        await this.executeTask('load', async () => {
            try {
                const viewOutput = await this.deps.bgModules.search.getView({
                    token: this.deps.token,
                })
                if (signal.aborted) return
                this.setState({ viewOutput })
            } catch (error) {
                if (!signal.aborted) {
                    this.currentInputs.onNotViewToken()
                }
                throw error
            }
        })
    }

    joinView = async (role: JoinViewInput['role']) => {
        if (this.state.joinState === 'running') {
            return
        }
        if (
            role === 'writer' &&
            this.state.viewOutput?.canJoinAsCollaborator !== true
        ) {
            return
        }

        const signal = this.signal
        await this.executeTask('join', () =>
            Effect.gen({ self: this }, function* () {
                const viewOutput = yield* Effect.tryPromise({
                    try: () =>
                        this.deps.bgModules.search.joinView({
                            token: this.deps.token,
                            role,
                        }),
                    catch: (error) => new Error(normalizeErrorMessage(error)),
                })
                this.setState({
                    loadState: 'success',
                    viewOutput,
                    joinedViewId: viewOutput.view.id,
                })
                // The join finishes after the page is left, and then the URL belongs to another page.
                if (!signal.aborted) {
                    window.history.replaceState(
                        window.history.state,
                        '',
                        getJoinedDashboardViewUrl(viewOutput.view.id),
                    )
                }
            }).pipe(Effect.uninterruptible),
        )
    }
}
