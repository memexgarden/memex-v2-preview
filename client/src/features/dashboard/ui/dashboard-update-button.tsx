import { useLogic } from '@/features/core/logic/use-logic'
import { GlassButton } from '@/features/core/ui/project-registry/overlay-button/glass'
import type { ErrorHandlingBackgroundRemoteInterface } from '@/features/error-handling/background/types'
import { DashboardUpdateLogic } from './dashboard-update-logic'

export function DashboardUpdateButton(props: {
    errorHandling: ErrorHandlingBackgroundRemoteInterface
    whenReady?: () => Promise<void>
}) {
    const { logic, state } = useLogic({
        LogicClass: DashboardUpdateLogic,
        deps: { errorHandling: props.errorHandling },
        inputs: { whenReady: props.whenReady },
    })
    if (!state.isUpdateAvailable) {
        return null
    }
    return (
        <GlassButton
            size="sm"
            loading={state.updateState === 'running'}
            onClick={() => void logic.update()}
        >
            {state.updateState === 'error'
                ? 'Update failed. Retry'
                : 'Update available'}
        </GlassButton>
    )
}
