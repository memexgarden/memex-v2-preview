import type { FC, ReactNode } from 'react'
import type { ConnectInstanceApprovalBackgroundRemoteInterface } from '@/features/auth/background/connect-instance-approval-background'
import {
    MEMEX_SERVICES_MIN_BALANCE_MICROS,
    type ConnectSelfHostedInstanceRequest,
} from '@app/common/features/memex-services/contracts'
import {
    MEMEX_PRICES,
    formatEmbeddingPrice,
} from '@app/common/features/memex-services/prices'
import { formatCredits } from '@app/common/features/entitlements/utils/usage-balance'
import { useLogic } from '@/features/core/logic/use-logic'
import { Button } from '@/features/core/ui/coss/button'
import { MessagePanel } from '@/features/core/ui/components/message-panel'
import { Spinner } from '@/features/core/ui/coss/spinner'
import { AddCreditsView } from '@/features/entitlements/ui/add-credits'
import type { OptionsContextType } from '@/options-script/types'
import { ConnectInstanceConsentLogic } from './connect-instance-consent-logic'
import { ConnectInstanceFrameLogic } from './connect-instance-frame-logic'

// This page runs on memex.garden, whose own prices are the current ones.
const EMBEDDING_PRICE = formatEmbeddingPrice(MEMEX_PRICES)

/** The pages that an instance shows in a frame, on the background of its dialog. */
export const ConnectInstanceFrame: FC<{
    request: ConnectSelfHostedInstanceRequest
    children: ReactNode
}> = ({ request, children }) => {
    const { logic } = useLogic({
        LogicClass: ConnectInstanceFrameLogic,
        deps: {},
        inputs: { request },
    })
    const { setContent } = logic
    return (
        <div className="min-h-dvh bg-popover">
            <div ref={setContent}>{children}</div>
        </div>
    )
}

const FramedMessage: FC<{
    title: string
    description: string
    action?: { label: string; onClick: () => void }
}> = ({ title, description, action }) => (
    <main>
        <MessagePanel
            title={title}
            subtitle={description}
            primaryAction={action}
        />
    </main>
)

export const ConnectInstanceConsent: FC<{
    context: OptionsContextType
    request: ConnectSelfHostedInstanceRequest
    email: string
    connectInstanceApproval: ConnectInstanceApprovalBackgroundRemoteInterface
}> = ({ context, request, email, connectInstanceApproval }) => {
    const { logic, state } = useLogic({
        LogicClass: ConnectInstanceConsentLogic,
        deps: {
            entitlements: context.bgModules.entitlements,
            errorHandling: context.bgModules.errorHandling,
            connectInstanceApproval,
        },
        inputs: { request },
    })
    const connect = () => void logic.connect()

    if (state.connectState === 'error') {
        return (
            <FramedMessage
                title="Your account is not connected yet"
                description={state.connectError ?? ''}
                action={{ label: 'Try again', onClick: connect }}
            />
        )
    }
    if (state.connectState === 'success') {
        return (
            <main className="p-4">
                <AddCreditsView
                    onPaid={logic.finish}
                    packsFooter={
                        <div className="flex flex-col gap-4 px-1 pt-4">
                            <p className="text-sm text-muted-foreground">
                                {`AI search on ${new URL(request.instanceOrigin).host} costs ${EMBEDDING_PRICE}.`}
                            </p>
                            {state.balanceMicros >=
                                MEMEX_SERVICES_MIN_BALANCE_MICROS && (
                                <Button
                                    variant="outline"
                                    onClick={logic.finish}
                                >
                                    {`Use my ${formatCredits(state.balanceMicros)} credits`}
                                </Button>
                            )}
                        </div>
                    }
                />
            </main>
        )
    }
    if (state.connectState === 'running' || state.approved) {
        return (
            <main className="flex justify-center p-6">
                <Spinner role="status" aria-label="Signing in" />
            </main>
        )
    }
    return (
        <FramedMessage
            title={`Continue as ${email}?`}
            description={`${new URL(request.instanceOrigin).host} uses the credits of this account for AI search and the social content it fetches.`}
            action={{ label: 'Continue', onClick: connect }}
        />
    )
}

export const ConnectInstanceInvalidLink: FC = () => (
    <FramedMessage
        title="This link is incomplete"
        description="Go back to the AI search setup on your server and start it again."
    />
)
