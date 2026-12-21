import { Logic, type TaskState } from '@app/common/features/core/logic/logic'
import type {
    ConnectInstanceFrameMessage,
    ConnectSelfHostedInstanceRequest,
} from '@app/common/features/memex-services/contracts'
import type { ConnectInstanceApprovalBackgroundRemoteInterface } from '@/features/auth/background/connect-instance-approval-background'
import type { OptionsContextType } from '@/options-script/types'

type Dependencies = Pick<
    OptionsContextType['bgModules'],
    'entitlements' | 'errorHandling'
> & {
    connectInstanceApproval: ConnectInstanceApprovalBackgroundRemoteInterface
    initialInputs: { request: ConnectSelfHostedInstanceRequest }
}

type State = {
    /** The person approved this instance before, so the page does not ask again. */
    approved: boolean
    connectState: TaskState
    connectError: string | null
    balanceMicros: number
}

/** Lets a self-hosted instance spend the credits of the signed-in account. */
export class ConnectInstanceConsentLogic extends Logic<Dependencies, State> {
    constructor(deps: Dependencies) {
        super({
            deps,
            initialState: {
                approved: deps.connectInstanceApproval.isApproved(
                    deps.initialInputs.request,
                ),
                connectState: 'pristine',
                connectError: null,
                balanceMicros: 0,
            },
        })
    }

    protected async onInitialize(): Promise<void> {
        if (this.state.approved) await this.connect()
    }

    connect = async (): Promise<void> => {
        const { instanceId, tokenDigest } = this.currentInputs.request
        await this.executeTask('connect', async () => {
            try {
                const { balanceMicros } =
                    await this.deps.entitlements.connectSelfHostedInstance({
                        instanceId,
                        tokenDigest,
                    })
                if (this.signal.aborted) return
                this.deps.connectInstanceApproval.approve(
                    this.currentInputs.request,
                )
                this.setState({ balanceMicros })
                this.tellInstance({ type: 'memex-services:connected' })
            } catch (error) {
                this.deps.errorHandling.events.emitDetached({
                    type: 'captureError',
                    error,
                    options: {
                        context: 'connect self-hosted instance',
                        errorClass: 'red',
                    },
                })
                throw error
            }
        })
    }

    /** The account has credits: the instance closes the frame. */
    finish = (): void => {
        this.tellInstance({ type: 'memex-services:done' })
    }

    private tellInstance(message: ConnectInstanceFrameMessage): void {
        window.parent.postMessage(
            message,
            this.currentInputs.request.instanceOrigin,
        )
    }
}
