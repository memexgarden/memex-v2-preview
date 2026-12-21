import { Logic } from '@app/common/features/core/logic/logic'

type DashboardPageLogicProps = {
    eventName: string
    sharedToken: string | undefined
    sharedInviteId: string | undefined
    sharedResourceId: string | undefined
    rootDashboardLocationKey: string | undefined
}

type RootDashboardRouteRequest = {
    locationKey: string
    requestedRoute: { id: number; request: { route: 'search' } }
}

export class DashboardPageLogic extends Logic<
    { initialInputs: DashboardPageLogicProps },
    {
        optimisticSharedToken: string | undefined
        rootDashboardRouteRequest: RootDashboardRouteRequest | undefined
    }
> {
    constructor(deps: { initialInputs: DashboardPageLogicProps }) {
        const locationKey = deps.initialInputs.rootDashboardLocationKey
        super({
            deps,
            initialState: {
                optimisticSharedToken: undefined,
                rootDashboardRouteRequest:
                    locationKey === undefined
                        ? undefined
                        : {
                              locationKey,
                              requestedRoute: {
                                  id: 1,
                                  request: { route: 'search' },
                              },
                          },
            },
        })
    }

    protected async onInitialize(): Promise<void> {
        const eventName = this.currentInputs.eventName
        const handleOptimisticSharedNavigation = (event: Event): void => {
            const detail = (event as CustomEvent<{ token: string }>).detail
            this.setState({ optimisticSharedToken: detail.token })
        }
        window.addEventListener(eventName, handleOptimisticSharedNavigation)
        this.registerCleanup(() => {
            window.removeEventListener(
                eventName,
                handleOptimisticSharedNavigation,
            )
        })
        this.clearOptimisticSharedToken()
    }

    protected onInputsChange(previous: DashboardPageLogicProps): void {
        const inputs = this.currentInputs
        this.updateRootDashboardRouteRequest(inputs.rootDashboardLocationKey)
        if (
            previous.sharedToken !== inputs.sharedToken ||
            previous.sharedInviteId !== inputs.sharedInviteId ||
            previous.sharedResourceId !== inputs.sharedResourceId
        ) {
            this.clearOptimisticSharedToken()
        }
    }

    /** Clears the optimistic token when the URL has no shared target. */
    private clearOptimisticSharedToken(): void {
        const { sharedToken, sharedInviteId, sharedResourceId } =
            this.currentInputs
        if (
            sharedToken != null ||
            sharedResourceId != null ||
            sharedInviteId != null
        ) {
            return
        }
        if (this.state.optimisticSharedToken !== undefined) {
            this.setState({ optimisticSharedToken: undefined })
        }
    }

    private updateRootDashboardRouteRequest(
        locationKey: string | undefined,
    ): void {
        const previous = this.state.rootDashboardRouteRequest
        if (
            locationKey === undefined ||
            locationKey === previous?.locationKey
        ) {
            return
        }

        this.setState({
            rootDashboardRouteRequest: {
                locationKey,
                requestedRoute: {
                    id: (previous?.requestedRoute.id ?? 0) + 1,
                    request: { route: 'search' },
                },
            },
        })
    }
}
