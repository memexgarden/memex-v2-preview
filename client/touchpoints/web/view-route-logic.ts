import { Logic, type TaskState } from '@app/common/features/core/logic/logic'
import { classifySharedInviteError } from '@/features/sharing/utils/shared-invite-error'
import type { OptionsContextType } from '@/options-script/types'

export type SharedInviteRouteDeps = {
    inviteToken?: string
    search: OptionsContextType['bgModules']['search']
    errorHandling: OptionsContextType['bgModules']['errorHandling']
}

export class ViewRouteLogic extends Logic<
    SharedInviteRouteDeps,
    { resolveInviteState: TaskState; resolveInviteError: string | null }
> {
    constructor(deps: SharedInviteRouteDeps) {
        super({
            deps,
            initialState: {
                resolveInviteState: deps.inviteToken ? 'pristine' : 'success',
                resolveInviteError: null,
            },
        })
    }

    protected async onInitialize(): Promise<void> {
        const inviteToken = this.deps.inviteToken
        if (!inviteToken) {
            return
        }
        await this.executeTask('resolveInvite', async () => {
            try {
                await this.deps.search.resolveSharedInvite({ key: inviteToken })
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
                            context: 'web-app:view-invite',
                            errorClass: 'yellow',
                        },
                    })
                }
                throw new Error(classified.message)
            }
        })
    }
}
