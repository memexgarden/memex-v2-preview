import { useLogic } from '@/features/core/logic/use-logic'
import { MessagePanel } from '@/features/core/ui/components/message-panel'
import {
    Alert,
    AlertAction,
    AlertDescription,
} from '@/features/core/ui/coss/alert'
import { Button } from '@/features/core/ui/coss/button'
import { Spinner } from '@/features/core/ui/coss/spinner'
import { useGlobalReader } from '@/features/core/ui/global-logic-provider'
import { CreditPrices } from '@/features/entitlements/ui/add-credits'
import { CoinsIcon } from '@/features/icons'
import { useUIContext } from '@/ui-scripts/context-provider'
import { getSelfHostedPublicOrigin } from '../../self-hosted-public-origin'
import { MemexAccountConnectDialog } from './connect-dialog'
import { MemexAccountLogic } from './logic'

/**
 * In place of the Add Credits view on a self-hosted server. memex.garden runs
 * in a frame to sign in and buy credits, because only its own page may sell them.
 */
export function MemexGardenCreditsPrompt() {
    const { services, bgModules, globalLogic } = useUIContext()
    const features = useGlobalReader('selfHostingFeatures')
    const { logic, state } = useLogic({
        LogicClass: MemexAccountLogic,
        deps: {
            adminUpdate: services.adminUpdate,
            errorHandling: bgModules.errorHandling,
            features,
        },
        inputs: {
            auth: bgModules.auth,
            // The overlay registry shows this prompt only on a self-hosted server.
            publicOrigin: getSelfHostedPublicOrigin() ?? '',
            onChange: globalLogic.hideFullScreenOverlay,
            connected: false,
        },
    })

    return (
        // The wrapper scrolls, so the icon tile above the panel's edge is not clipped.
        <div className="min-h-0 w-105 max-w-full overflow-y-auto scrollbar-gutter-both">
            <MessagePanel
                size="compact"
                icon={<CoinsIcon aria-hidden="true" />}
                // EmptyTitle renders a div; the overlay needs a heading.
                title={<h2>This needs memex.garden credits</h2>}
                subtitle={
                    state.canSignIn
                        ? 'This server gets social posts, videos and AI search from memex.garden. Add credits to your memex.garden account to keep saving them.'
                        : 'This server gets social posts, videos and AI search from memex.garden. Open the settings of this server in a browser to add credits.'
                }
                primaryAction={
                    state.canSignIn
                        ? {
                              label: 'Add credits',
                              loading: state.requesting,
                              onClick: () => void logic.connect(),
                          }
                        : undefined
                }
            >
                {(state.error || state.loadError) && (
                    <Alert variant="error">
                        <AlertDescription>
                            {state.error?.message ?? state.loadError}
                        </AlertDescription>
                    </Alert>
                )}
                {(state.prices || state.pricesLoadError) && (
                    // EmptyContent centres and balances its lines; the table, the estimate and the error fill theirs.
                    <div className="w-full text-start text-wrap">
                        {state.prices ? (
                            <>
                                <CreditPrices
                                    items={state.prices.items}
                                    unfolded
                                />
                                <p className="mt-2 text-muted-foreground text-sm">
                                    {state.prices.estimate}
                                </p>
                            </>
                        ) : (
                            <Alert variant="error">
                                <AlertDescription>
                                    {state.pricesLoadError}
                                </AlertDescription>
                                <AlertAction>
                                    <Button
                                        variant="outline"
                                        size="sm"
                                        onClick={() => void logic.loadPrices()}
                                    >
                                        Retry
                                    </Button>
                                </AlertAction>
                            </Alert>
                        )}
                    </div>
                )}
                {!state.prices && !state.pricesLoadError && (
                    <Spinner aria-label="Loading the prices" />
                )}
                <MemexAccountConnectDialog frame={logic.plugins.frame} />
            </MessagePanel>
        </div>
    )
}
