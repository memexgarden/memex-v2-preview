import type { BackgroundServices } from '@/services/background/types'
import type { ChatGptComposerBackground } from '@/features/chatgpt-composer/background'
import type { ChatGptComposerRemoteInterface } from '@/features/chatgpt-composer/types'
import type { StorageModules } from '@/storage/types'
import type { PageInteractionsBackgroundRemoteInterface } from '@/features/page-interactions/background/types'
import type { AuthBackgroundRemoteInterface } from '@/features/auth/background/types'
import type { YoutubeTranscriptBackgroundRemoteInterface } from '@/features/youtube/background/types'
import type { MediaTranscriptionBackgroundRemoteInterface } from '@/features/media-transcription/background/types'
import type { MediaTranscriptionBackground } from '@/features/media-transcription/background'
import type { PermissionsBackgroundRemoteInterface } from '@/features/permissions/background/types'
import type { PermissionsBackground } from '@/features/permissions/background'
import type { SettingsBackgroundRemoteInterface } from '@/features/settings/background/types'
import type { PageInteractionsBackground } from '@/features/page-interactions/background'
import type { YoutubeTranscriptBackground } from '@/features/youtube/background'
import type { AuthBackground } from '@/features/auth/background'
import type { SettingsBackground } from '@/features/settings/background/settings-background'
import type { TwitterBackground } from '@/features/twitter/background'
import type { TwitterBackgroundRemoteInterface } from '@/features/twitter/background/types'
import type { OnboardingBackground } from '@/features/onboarding/background'
import type { OnboardingBackgroundRemoteInterface } from '@/features/onboarding/background/types'
import type { SearchBackgroundRemoteInterface } from '@/features/search/logic/types'
import type { PromptTemplatesBackground } from '@/features/prompt-templates/background'
import type { PromptTemplatesBackgroundRemoteInterface } from '@/features/prompt-templates/background/types'
import type { ImageSupportBackground } from '@/features/image-support/background/image-support-background'
import type { ImageSupportBackgroundRemoteInterface } from '@/features/image-support/background/types'
import type { FaviconsBackgroundRemoteInterface } from '@/features/favicons/background/types'
import type { FaviconsBackground } from '@/features/favicons/background'
import type { EntitlementsBackground } from '@/features/entitlements/background/entitlements-background'
import type { EntitlementsBackgroundRemoteInterface } from '@/features/entitlements/background/types'
import type { ErrorHandlingBackground } from '@/features/error-handling/background'
import type { ErrorHandlingBackgroundRemoteInterface } from '@/features/error-handling/background/types'
import type { TagPickerBackgroundRemoteInterface } from '@/features/tag-picker/types'
import type { SearchLogic } from '@/features/search'
import type { TagPickerBackground } from '@/features/tag-picker/background/tag-picker-background'

import type { TutorialBackgroundRemoteInterface } from '@/features/tutorial/background/types'
import type { TutorialBackground } from '@/features/tutorial/background'
import type { ContentScriptRemoteInterface } from '@/content-script/types'
import type { OptionsScriptRemoteInterface } from '@/options-script/types'
import type { RemoteClient } from '@/features/web-extension-rpc'
import type { LogicWithRPC } from '@/features/web-extension-rpc/stateful-logic/logic'
import type { BackgroundModuleRemoteInterface } from './common'
import type { WebExtensionBackgroundRemoteInterface } from '@/features/web-extension-api/background/types'
import type { WebExtensionBackground } from '@/features/web-extension-api/background'
import type { UserProfileBackgroundRemoteInterface } from '@/features/user-profile/background/types'
import type { UserProfileBackground } from '@/features/user-profile/background'
import type { LibraryResourcesBackgroundRemoteInterface } from '@/features/library-resources/background/types'
import type { LibraryResourcesBackground } from '@/features/library-resources/background'
import type { KindleImportBackgroundRemoteInterface } from '@/features/kindle-import/background/types'
import type { KindleImportBackground } from '@/features/kindle-import/background'
import type { SubstackImportBackgroundRemoteInterface } from '@/features/substack-import/background/types'
import type { SubstackImportBackground } from '@/features/substack-import/background'
import type { AgentChatBackground } from '@/features/agent-chat/background'
import type { AgentChatBackgroundRemoteInterface } from '@/features/agent-chat/background/types'
import type { AiExecutionsBackground } from '@/features/ai-runtime/background'
import type { AiExecutionsBackgroundRemoteInterface } from '@/features/ai-runtime/background/types'
import type { DashboardBackground } from '@/features/dashboard/background'
import type { DashboardBackgroundRemoteInterface } from '@/features/dashboard/background/types'
import type { InstagramBackground } from '@/features/instagram/background/instagram-background'
import type { InstagramBackgroundRemoteInterface } from '@/features/instagram/background/types'
import type { SearchPersistenceBackground } from '@/features/search/background'
import type { SearchPersistenceBackgroundRemoteInterface } from '@/features/search/background/types'
import type { SearchPerformanceBackground } from '@/features/search-performance/background'
import type { SearchPerformanceBackgroundRemoteInterface } from '@/features/search-performance/background/types'
import type { GlobalUIBackground } from '@/features/global-ui-state/background'
import type { GlobalUIBackgroundRemoteInterface } from '@/features/global-ui-state/background/types'
import type { KindleClippingsToolBackground } from '@/features/kindle-clippings/background'
import type { KindleClippingsToolBackgroundRemoteInterface } from '@/features/kindle-clippings/background/types'

export interface BackgroundContextType {
    modules: BackgroundModules
    services: BackgroundServices
    storage: StorageModules
    contentScriptRpcClient: RemoteClient<ContentScriptRemoteInterface>
    optionsScriptRpcClient: RemoteClient<OptionsScriptRemoteInterface>
}

export interface BackgroundModuleRemoteInterfaces extends Record<
    string,
    // oxlint-disable-next-line typescript/no-explicit-any
    BackgroundModuleRemoteInterface<any>
> {
    pageInteractions: PageInteractionsBackgroundRemoteInterface
    chatgptComposer: ChatGptComposerRemoteInterface
    youtubeTranscripts: YoutubeTranscriptBackgroundRemoteInterface
    auth: AuthBackgroundRemoteInterface
    settings: SettingsBackgroundRemoteInterface
    onboarding: OnboardingBackgroundRemoteInterface
    twitter: TwitterBackgroundRemoteInterface
    search: SearchBackgroundRemoteInterface
    promptTemplates: PromptTemplatesBackgroundRemoteInterface
    imageSupport: ImageSupportBackgroundRemoteInterface
    favicons: FaviconsBackgroundRemoteInterface
    entitlements: EntitlementsBackgroundRemoteInterface
    errorHandling: ErrorHandlingBackgroundRemoteInterface
    tagPicker: TagPickerBackgroundRemoteInterface
    mediaTranscription: MediaTranscriptionBackgroundRemoteInterface
    permissions: PermissionsBackgroundRemoteInterface
    tutorial: TutorialBackgroundRemoteInterface
    webExtension: WebExtensionBackgroundRemoteInterface
    userProfile: UserProfileBackgroundRemoteInterface
    libraryResources: LibraryResourcesBackgroundRemoteInterface
    kindleImport: KindleImportBackgroundRemoteInterface
    substackImport: SubstackImportBackgroundRemoteInterface
    aiExecutions: AiExecutionsBackgroundRemoteInterface
    /** @deprecated Legacy thread-storage RPC surface. */
    aiChat: AgentChatBackgroundRemoteInterface
    dashboard: DashboardBackgroundRemoteInterface
    instagram: InstagramBackgroundRemoteInterface
    searchPersistence: SearchPersistenceBackgroundRemoteInterface
    searchPerformance: SearchPerformanceBackgroundRemoteInterface
    globalUI: GlobalUIBackgroundRemoteInterface
    kindleClippingsTool: KindleClippingsToolBackgroundRemoteInterface
}

type BackgroundModule = Pick<
    // oxlint-disable-next-line typescript/no-explicit-any
    LogicWithRPC<any, any, any, any>,
    'initialize' | 'cleanup' | 'events' | 'remoteInterface'
>

type OnDemand<Implementation extends BackgroundModule> = Pick<
    Implementation,
    keyof BackgroundModule
> &
    Implementation['remoteInterface']

export interface BackgroundModules extends CoreBackgroundModules {
    substackImport: OnDemand<SubstackImportBackground>
}

export interface CoreBackgroundModules extends Record<
    string,
    BackgroundModule
> {
    pageInteractions: PageInteractionsBackground
    chatgptComposer: OnDemand<ChatGptComposerBackground>
    youtubeTranscripts: OnDemand<YoutubeTranscriptBackground>
    auth: AuthBackground
    settings: SettingsBackground
    onboarding: OnDemand<OnboardingBackground> &
        Pick<OnboardingBackground, 'setupEasyExtReload'>
    twitter: OnDemand<TwitterBackground>
    mediaTranscription: OnDemand<MediaTranscriptionBackground>
    search: SearchLogic
    promptTemplates: OnDemand<PromptTemplatesBackground>
    imageSupport: OnDemand<ImageSupportBackground>
    favicons: OnDemand<FaviconsBackground>
    entitlements: EntitlementsBackground
    errorHandling: ErrorHandlingBackground
    tagPicker: OnDemand<TagPickerBackground>
    permissions: PermissionsBackground
    tutorial: OnDemand<TutorialBackground>
    webExtension: OnDemand<WebExtensionBackground>
    userProfile: UserProfileBackground
    libraryResources: LibraryResourcesBackground
    kindleImport: OnDemand<KindleImportBackground> &
        Pick<KindleImportBackground, 'refreshForCurrentUser'>
    aiExecutions: OnDemand<AiExecutionsBackground>
    /** @deprecated Legacy thread-storage RPC surface. */
    aiChat: OnDemand<AgentChatBackground>
    dashboard: DashboardBackground
    instagram: OnDemand<InstagramBackground>
    searchPersistence: SearchPersistenceBackground
    searchPerformance: SearchPerformanceBackground
    globalUI: GlobalUIBackground
    kindleClippingsTool: OnDemand<KindleClippingsToolBackground>
}
