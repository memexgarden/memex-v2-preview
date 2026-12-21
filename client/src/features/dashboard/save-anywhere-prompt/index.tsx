import { useLogic } from '@/features/core/logic/use-logic'
import { useLogicState } from '@/features/core/logic/use-logic-state'
import { useUIContext } from '@/ui-scripts/context-provider'
import { SaveAnywherePromptLogic } from '../ui/save-anywhere-prompt-logic'
import { lazySurface } from '@/features/global-ui-state/ui/full-screen-overlay/lazy-surface'
const SaveAnywherePromptCard = lazySurface(
    async () => (await import('./card')).SaveAnywherePromptCard,
)

export const SaveAnywherePrompt = ({
    hasInstalledExtension,
    isMobileLayout,
    isAskVisible,
}: {
    hasInstalledExtension: boolean
    isMobileLayout: boolean
    isAskVisible?: boolean
}) => {
    const { bgModules, globalLogic, services } = useUIContext()
    const globalState = useLogicState(globalLogic)
    const settingsState = useLogicState(globalLogic.plugins.settings)
    const hasUser = globalState.user != null
    const userId = globalState.user?.id
    const hasUsedMobileApp =
        settingsState.settings == null
            ? null
            : settingsState.settings.mobileApp?.config.lastSeenAt != null
    const promptProps = {
        hasUser,
        userId,
        hasUsedMobileApp,
        hasInstalledExtension,
        isMobileLayout,
        isAskVisible,
    }
    const { logic, state } = useLogic({
        LogicClass: SaveAnywherePromptLogic,
        deps: {
            services: { logger: services.logger },
            bgModules,
            browserWindow: window,
        },
        inputs: promptProps,
    })
    const content = logic.getContent(
        promptProps,
        state.isDismissed,
        state.isDelayElapsed,
    )
    if (content == null) {
        return null
    }
    return (
        <SaveAnywherePromptCard
            content={content}
            onDismiss={logic.dismiss}
            onOpenUrl={logic.openUrl}
        />
    )
}
