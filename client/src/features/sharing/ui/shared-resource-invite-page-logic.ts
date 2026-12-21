import { Logic } from '@app/common/features/core/logic/logic'
import type { NavigateFunction } from 'react-router-dom'
import type { ExtUIContextType } from '@/ui-scripts/types'

interface SharedResourceInvitePageLogicDependencies {
    inviteId: string
    searchString: string
    search: ExtUIContextType['bgModules']['search']
    navigate: NavigateFunction
}

interface SharedResourceInvitePageLogicState {
    loadState: 'running' | 'success' | 'error'
    errorMessage: string | null
}

export type SharedResourceInvitePageLogicDeps = Record<never, never>
export type SharedResourceInvitePageLogicProps =
    SharedResourceInvitePageLogicDependencies

export class SharedResourceInvitePageLogic extends Logic<
    SharedResourceInvitePageLogicDeps & {
        initialInputs: SharedResourceInvitePageLogicProps
    },
    SharedResourceInvitePageLogicState
> {
    private ready = false

    private requestId = 0

    constructor(
        deps: SharedResourceInvitePageLogicDeps & {
            initialInputs: SharedResourceInvitePageLogicProps
        },
    ) {
        super({
            deps,
            initialState: { loadState: 'running', errorMessage: null },
        })
    }

    protected async onInitialize(): Promise<void> {
        this.ready = true
        void this.claimInvite()
    }

    protected onInputsChange(
        previous: SharedResourceInvitePageLogicProps,
    ): void {
        if (!this.ready) return
        if (
            previous.inviteId !== this.currentInputs.inviteId ||
            previous.searchString !== this.currentInputs.searchString ||
            previous.search !== this.currentInputs.search
        ) {
            void this.claimInvite()
        }
    }

    protected async onCleanup(): Promise<void> {
        this.requestId += 1
    }

    private async claimInvite(): Promise<void> {
        const requestId = ++this.requestId
        this.setState({ loadState: 'running', errorMessage: null })

        try {
            const { sharedResourceId } =
                await this.currentInputs.search.claimSharedResourceInvite({
                    inviteId: this.currentInputs.inviteId,
                })
            if (this.signal.aborted || requestId !== this.requestId) {
                return
            }

            const nextParams = new URLSearchParams(
                this.currentInputs.searchString,
            )
            nextParams.delete('sharedInvite')
            nextParams.set('sharedResourceId', sharedResourceId)
            this.currentInputs.navigate(
                `/dashboard${nextParams.toString() ? `?${nextParams.toString()}` : ''}`,
                { replace: true },
            )
            this.setState({ loadState: 'success' })
        } catch (error) {
            if (this.signal.aborted || requestId !== this.requestId) {
                return
            }
            this.setState({
                loadState: 'error',
                errorMessage:
                    error instanceof Error
                        ? error.message
                        : 'Failed to claim shared invite',
            })
        }
    }
}
