import type { AuthServiceInterface } from '@app/common/features/auth/services/types'
import { useLogic } from '@/features/core/logic/use-logic'
import { useGlobalReader } from '@/features/core/ui/global-logic-provider'
import type { ErrorHandlingBackgroundRemoteInterface } from '@/features/error-handling/background/types'
import type { AdminUpdateServiceInterface } from '../../services/types'
import { AiSearchSetupLogic } from './logic'

type Inputs = ConstructorParameters<
    typeof AiSearchSetupLogic
>[0]['initialInputs']

/** The AI search setup of a page that offers it, with the services of that page. */
export function useAiSearchSetup(
    {
        services,
        bgModules,
    }: {
        services: { adminUpdate: AdminUpdateServiceInterface }
        bgModules: {
            auth: Pick<AuthServiceInterface, 'refreshIdToken'>
            errorHandling: ErrorHandlingBackgroundRemoteInterface
        }
    },
    inputs: Inputs,
) {
    const features = useGlobalReader('selfHostingFeatures')
    return useLogic({
        LogicClass: AiSearchSetupLogic,
        deps: {
            auth: bgModules.auth,
            adminUpdate: services.adminUpdate,
            errorHandling: bgModules.errorHandling,
            features,
        },
        inputs,
    })
}
