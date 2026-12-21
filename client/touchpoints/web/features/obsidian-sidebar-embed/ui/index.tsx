import type { FC, ReactNode } from 'react'
import { cn } from '@/features/core/ui/coss/lib/utils'
import { Alert, AlertDescription } from '@/features/core/ui/coss/alert'
import { useLogic } from '@/features/core/logic/use-logic'
import { useLogicState } from '@/features/core/logic/use-logic-state'
import { useUIContext } from '@/ui-scripts/context-provider'
import { ObsidianSidebarBridgeService } from '../services/bridge'
import { ObsidianSidebarLogic } from './logic'
const bridgeService = new ObsidianSidebarBridgeService(window)
export const ObsidianHostedDashboardSurface: FC<{
    children: ReactNode
}> = ({ children }) => {
    const context = useUIContext()
    const websiteInputs1: ConstructorParameters<
        typeof ObsidianSidebarLogic
    >[0]['initialInputs'] = {
        bridgeService,
        context,
    }
    const globalState = useLogicState(context.globalLogic)
    const colorTheme = globalState.colorTheme
    const { state } = useLogic({
        LogicClass: ObsidianSidebarLogic,
        deps: {},
        inputs: websiteInputs1,
    })
    return (
        <div
            data-theme={state.bridgeTheme ?? colorTheme}
            className={cn(
                'h-screen w-screen overflow-hidden bg-background',
                undefined,
            )}
        >
            {state.authSessionError && (
                <Alert variant="error">
                    <AlertDescription>
                        {state.authSessionError}
                    </AlertDescription>
                </Alert>
            )}
            {children}
        </div>
    )
}
export default ObsidianHostedDashboardSurface
