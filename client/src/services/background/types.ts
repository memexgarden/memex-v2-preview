import type { PageInteractionsServicesInterface } from '@/features/page-interactions/services/types'
import type { AppAuthServiceInterface } from '@/features/auth/services/types'
import type { SharedServices } from '../shared/types'
import type { CommonDataClient } from '@app/common/storage/database-client-types'
import type { TwitterServiceInterface } from '@/features/twitter/services/types'
import type {
    CommonClientServiceDeps,
    CommonClientServices,
} from '@/services/types'
import type { CloudFunctionRequestHeadersProvider } from '@app/common/features/cloud-functions/services/types'
import type { RemoteClient } from '@/features/web-extension-rpc'
import type { ContentScriptRemoteInterface } from '@/content-script/types'
import type { OptionsScriptRemoteInterface } from '@/options-script/types'
import type { PermissionsServiceInterface } from '@/features/permissions/services/types'
import type { ContentProcessingRealtimeServiceInterface } from '@/features/page-interactions/services/content-processing-realtime'
import type { ContentChangesRealtimeServiceInterface } from '@/features/page-interactions/services/content-changes-realtime'
import type { AiRuntimeServiceInterface } from '@/features/ai-runtime/services/types'
import type { MemexCompatibilityErrorEnvelope } from '@app/common/features/self-hosting/contracts'

export type BackgroundServices = SharedServices &
    CommonClientServices & {
        pageInteractions: PageInteractionsServicesInterface
        contentProcessingRealtime: ContentProcessingRealtimeServiceInterface
        contentChangesRealtime: ContentChangesRealtimeServiceInterface
        auth: AppAuthServiceInterface
        twitter: TwitterServiceInterface
        permissions: PermissionsServiceInterface
        aiRuntime?: AiRuntimeServiceInterface
    }

export interface BackgroundServicesDeps extends CommonClientServiceDeps {
    getServices(): BackgroundServices
    adminUpdate?: SharedServices['adminUpdate']
    webExtAPIs: typeof chrome
    db: CommonDataClient
    getApiUrl: () => string
    getFunctionsUrl: () => string
    getPublishableKey: () => string
    fetch?: typeof fetch
    getFunctionRequestHeaders?: CloudFunctionRequestHeadersProvider
    onCompatibilityError?: (
        envelope: MemexCompatibilityErrorEnvelope,
    ) => void | Promise<void>
    contentScriptRpcClient: RemoteClient<ContentScriptRemoteInterface>
    optionsScriptRpcClient: RemoteClient<OptionsScriptRemoteInterface>
}
