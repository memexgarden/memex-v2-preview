import type { FC } from 'react'
import { AgentPluginSetup } from './agent-plugin-setup'
import { useUIContext } from '@/ui-scripts/context-provider'

export const AISubscriptionSetupOverlay: FC<{
    /** Shown in the phone dashboard's bottom sheet. */
    isMobile?: boolean
}> = ({ isMobile }) => {
    const { globalLogic } = useUIContext()
    const closeOverlay = () => globalLogic.hideFullScreenOverlay()

    return (
        <AgentPluginSetup
            source="dashboard-ask"
            initialTitle="Connect your AI to ask questions"
            initialSubtitle="Use your existing subscription"
            isMobile={isMobile}
            subscriptionOnly
            onConnected={closeOverlay}
            onClose={closeOverlay}
        />
    )
}
