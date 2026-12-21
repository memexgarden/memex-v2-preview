import { buildSharedAskPath } from '@app/common/features/sharing/shared-link-url'
import { Logic } from '@app/common/features/core/logic/logic'
import type { OptionsContextType } from '@/options-script/types'

type SharedDashboardResourceRouteLogicInputs = {
    sharedResourceId: string
    locationSearch: string
    search: OptionsContextType['bgModules']['search']
}

export class SharedDashboardResourceRouteLogic extends Logic<
    { initialInputs: SharedDashboardResourceRouteLogicInputs },
    { redirectPath: string | null; shouldRenderSharedPage: boolean }
> {
    private loadRunId = 0

    constructor(deps: {
        initialInputs: SharedDashboardResourceRouteLogicInputs
    }) {
        super({
            deps,
            initialState: { redirectPath: null, shouldRenderSharedPage: false },
        })
    }

    protected async onInitialize(): Promise<void> {
        this.loadResource()
    }

    protected onInputsChange(
        previous: SharedDashboardResourceRouteLogicInputs,
    ): void {
        const inputs = this.currentInputs
        if (
            previous.sharedResourceId !== inputs.sharedResourceId ||
            previous.locationSearch !== inputs.locationSearch ||
            previous.search !== inputs.search
        ) {
            this.loadResource()
        }
    }

    private loadResource(): void {
        this.loadRunId += 1
        const runId = this.loadRunId
        const { sharedResourceId, locationSearch, search } = this.currentInputs
        const signal = this.signal
        const isCurrent = () => runId === this.loadRunId && !signal.aborted
        this.setState({ redirectPath: null, shouldRenderSharedPage: false })
        void search
            .getSharedResource({ sharedResourceId })
            .then((resource) => {
                if (!isCurrent()) {
                    return
                }
                if (
                    resource.resourceType === 'library_entry' &&
                    resource.contentType === 'chatThread'
                ) {
                    const thread = resource.entities.find(
                        (entity) => entity.type === 'chatThread',
                    )
                    if (thread) {
                        this.setState({
                            redirectPath: buildDashboardContentRedirectPath(
                                locationSearch,
                                thread.id,
                            ),
                        })
                        return
                    }
                }
                this.setState({ shouldRenderSharedPage: true })
            })
            .catch(() => {
                if (!isCurrent()) {
                    return
                }
                this.setState({ shouldRenderSharedPage: true })
            })
    }
}

function buildDashboardContentRedirectPath(search: string, contentId: string) {
    const params = new URLSearchParams(search)
    params.delete('sharedResourceId')
    params.set('content_id', contentId)
    params.set('threadId', contentId)
    const queryString = params.toString()
    return `${buildSharedAskPath({ threadContentEntityId: contentId })}${queryString ? `?${queryString}` : ''}`
}
