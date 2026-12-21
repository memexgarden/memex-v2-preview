import { GlobalUILogic } from '~/features/global-ui-state/ui/logic'
import type { MemexTestOptions } from '@app/common/features/testing/database'
import type { AppDependencies } from '~/setup/types'
import { setupDependencies } from '~/setup/dependencies.tests'
import type { MobileStorageModules } from '~/storage/types'

export interface MobileAppTestContext extends AppDependencies {
    globalLogic: GlobalUILogic
    storage: MobileStorageModules
}

export interface MobileAppTestOptions extends MemexTestOptions {}

export async function setupMobileAppTest(
    _options: MobileAppTestOptions,
): Promise<MobileAppTestContext> {
    const deps = setupDependencies()
    const globalLogic = new GlobalUILogic(deps)

    return {
        globalLogic,
        ...deps,
    }
}
