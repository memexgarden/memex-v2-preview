import type { hydrateUserSettingsFromStorage } from '@app/common/features/users/settings-storage'
import type { useUIContext } from '@/ui-scripts/context-provider'
import type { SettingsLogic } from '../logic'
import type { SettingsLogicState } from '../logic-state'
import type { SettingsViewLogic, SettingsViewLogicState } from '../view-logic'
export interface SettingsPageProps {
    context: ReturnType<typeof useUIContext>
    logic: SettingsLogic
    state: SettingsLogicState
    viewLogic: SettingsViewLogic
    viewState: SettingsViewLogicState
    settings: ReturnType<typeof hydrateUserSettingsFromStorage>
}
