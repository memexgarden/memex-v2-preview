import { Logic, type TaskState } from '@app/common/features/core/logic/logic'
import { classifySharedInviteError } from '@/features/sharing/utils/shared-invite-error'
import type { SharedInviteRouteDeps } from './view-route-logic'

export class SearchRouteLogic extends Logic<
    SharedInviteRouteDeps,
    {
        sharedResourceId: string | null
        resolveState: TaskState
        resolveError: string | null
    }
> {
    constructor(deps: SharedInviteRouteDeps) {
        super({
            deps,
            initialState: {
                sharedResourceId: null,
                resolveState: deps.inviteToken ? 'pristine' : 'success',
                resolveError: null,
            },
        })
    }

    protected async onInitialize(): Promise<void> {
        const inviteToken = this.deps.inviteToken
        if (!inviteToken) {
            return
        }
        await this.executeTask('resolve', async () => {
            try {
                const resolved = await this.deps.search.resolveSharedInvite({
                    key: inviteToken,
                })
                if (this.signal.aborted) {
                    return
                }
                this.setState({
                    sharedResourceId:
                        resolved.kind === 'public_resource' &&
                        resolved.resourceType === 'search_scope'
                            ? resolved.sharedResourceId
                            : null,
                })
            } catch (error) {
                if (this.signal.aborted) {
                    return
                }
                const classified = classifySharedInviteError(error)
                if (!classified.isExpectedClientError) {
                    this.deps.errorHandling.events.emitDetached({
                        type: 'captureError',
                        error,
                        options: {
                            context: 'web-app:search-invite',
                            errorClass: 'yellow',
                        },
                    })
                }
                throw new Error(classified.message)
            }
        })
    }
}
