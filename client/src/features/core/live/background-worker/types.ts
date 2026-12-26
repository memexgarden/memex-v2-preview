import type { BackgroundServices } from "@/features/core/live/services/background/types";
import type { ChatGptComposerBackgroundLogic } from "@/features/chatgpt-composer/logic/chat-gpt-composer-background-logic";
import type { ChatGptComposerRemoteInterface } from "@/features/chatgpt-composer/types";
import type { StorageModules } from "@/features/core/live/storage/types";
import type { PageInteractionsBackgroundRemoteInterface } from "@/features/page-interactions/logic/types";
import type { AuthBackgroundRemoteInterface } from "@/features/auth/logic/types";
import type { YoutubeTranscriptBackgroundRemoteInterface } from "@/features/youtube/logic/types";
import type { MediaTranscriptionBackgroundRemoteInterface } from "@/features/media-transcription/logic/types";
import type { MediaTranscriptionBackgroundLogic } from "@/features/media-transcription/logic/media-transcription-background-logic";
import type { PermissionsBackgroundRemoteInterface } from "@/features/permissions/logic/types";
import type { PermissionsBackgroundLogic } from "@/features/permissions/logic/permissions-background-logic";
import type { SettingsBackgroundRemoteInterface } from "@/features/settings/logic/types";
import type { PageInteractionsBackgroundLogic } from "@/features/page-interactions/logic/page-interactions-background-logic";
import type { YoutubeTranscriptBackgroundLogic } from "@/features/youtube/logic/youtube-transcript-background-logic";
import type { AuthBackgroundLogic } from "@/features/auth/logic/auth-background-logic";
import type { SettingsBackgroundLogic } from "@/features/settings/logic/settings-background-logic";
import type { TwitterBackgroundLogic } from "@/features/twitter/logic/twitter-background-logic";
import type { TwitterBackgroundRemoteInterface } from "@/features/twitter/logic/types";
import type { OnboardingBackgroundLogic } from "@/features/onboarding/logic/onboarding-background-logic";
import type { OnboardingBackgroundRemoteInterface } from "@/features/onboarding/logic/types";
import type { SearchBackgroundRemoteInterface } from "@/features/search/logic/types";
import type { PromptTemplatesBackgroundLogic } from "@/features/prompt-templates/logic/prompt-templates-background-logic";
import type { PromptTemplatesBackgroundRemoteInterface } from "@/features/prompt-templates/logic/types";
import type { ImageSupportBackgroundLogic } from "@/features/images/logic/image-support-background-logic";
import type { ImageSupportBackgroundRemoteInterface } from "@/features/images/logic/types";
import type { EntitlementsBackgroundLogic } from "@/features/entitlements/logic/entitlements-background-logic";
import type { EntitlementsBackgroundRemoteInterface } from "@/features/entitlements/logic/types";
import type { ErrorHandlingBackgroundLogic } from "@/features/error-handling/logic/error-handling-background-logic";
import type { ErrorHandlingBackgroundRemoteInterface } from "@/features/error-handling/logic/types";
import type { TagPickerBackgroundRemoteInterface } from "@/features/tag-picker/types";
import type { SearchBackgroundLogic } from "@/features/search/logic/search-background-logic";
import type { TagPickerBackgroundLogic } from "@/features/tag-picker/logic/tag-picker-background-logic";

import type { TutorialBackgroundRemoteInterface } from "@/features/tutorial/logic/types";
import type { TutorialBackgroundLogic } from "@/features/tutorial/logic/tutorial-background-logic";
import type { ContentScriptRemoteInterface } from "@/features/core/live/content-script/types";
import type { OptionsScriptRemoteInterface } from "@/features/core/live/options-script/types";
import type { RemoteClient } from "@/features/web-extension-rpc/utils/web-extension-rpc";
import type { LogicWithRPC } from "@/features/core/utils/rpc/logic-with-rpc";
import type { BackgroundModuleRemoteInterface } from "./common";
import type { WebExtensionBackgroundRemoteInterface } from "@/features/web-extension-api/logic/types";
import type { WebExtensionBackgroundLogic } from "@/features/web-extension-api/logic/web-extension-background-logic";
import type { UserProfileBackgroundRemoteInterface } from "@/features/user-profile/logic/types";
import type { UserProfileBackgroundLogic } from "@/features/user-profile/logic/user-profile-background-logic";
import type { LibraryResourcesBackgroundRemoteInterface } from "@/features/library-resources/logic/types";
import type { LibraryResourcesBackgroundLogic } from "@/features/library-resources/logic/library-resources-background-logic";
import type { KindleImportBackgroundRemoteInterface } from "@/features/kindle-import/logic/types";
import type { KindleImportBackgroundLogic } from "@/features/kindle-import/logic/kindle-import-background-logic";
import type { SubstackImportBackgroundRemoteInterface } from "@/features/substack-import/logic/types";
import type { SubstackImportBackgroundLogic } from "@/features/substack-import/logic/substack-import-background-logic";
import type { AgentChatBackgroundLogic } from "@/features/ai-chat/logic/agent-chat-background-logic";
import type { AgentChatBackgroundRemoteInterface } from "@/features/ai-chat/logic/types";
import type { AiExecutionsBackgroundLogic } from "@/features/ai-runtime/logic/ai-executions-background-logic";
import type { AiExecutionsBackgroundRemoteInterface } from "@/features/ai-runtime/logic/types";
import type { DashboardBackgroundLogic } from "@/features/dashboard/logic/dashboard-background-logic";
import type { DashboardBackgroundRemoteInterface } from "@/features/dashboard/logic/types";
import type { InPageStandbyBackgroundLogic } from "@/features/in-page-ui/logic/in-page-standby-background-logic";
import type { InPageStandbyBackgroundRemoteInterface } from "@/features/in-page-ui/types";
import type { InstagramBackgroundLogic } from "@/features/instagram/logic/instagram-background-logic";
import type { InstagramBackgroundRemoteInterface } from "@/features/instagram/logic/types";
import type { SearchPersistenceBackgroundLogic } from "@/features/search/logic/search-persistence-background-logic";
import type { SearchPersistenceBackgroundRemoteInterface } from "@/features/search/logic/types";
import type { SearchPerformanceBackgroundLogic } from "@/features/search-performance/logic/search-performance-background-logic";
import type { SearchPerformanceBackgroundRemoteInterface } from "@/features/search-performance/logic/types";
import type { GlobalUIBackgroundLogic } from "@/features/global-ui-state/logic/global-ui-background-logic";
import type { GlobalUIBackgroundRemoteInterface } from "@/features/global-ui-state/logic/types";
import type { KindleClippingsToolBackgroundLogic } from "@/features/kindle-clippings/logic/kindle-clippings-tool-background-logic";
import type { KindleClippingsToolBackgroundRemoteInterface } from "@/features/kindle-clippings/logic/types";

export interface BackgroundContextType {
  modules: BackgroundModules;
  services: BackgroundServices;
  storage: StorageModules;
  contentScriptRpcClient: RemoteClient<ContentScriptRemoteInterface>;
  optionsScriptRpcClient: RemoteClient<OptionsScriptRemoteInterface>;
}

export interface BackgroundModuleRemoteInterfaces extends Record<
  string,
  // oxlint-disable-next-line typescript/no-explicit-any
  BackgroundModuleRemoteInterface<any>
> {
  pageInteractions: PageInteractionsBackgroundRemoteInterface;
  chatgptComposer: ChatGptComposerRemoteInterface;
  youtubeTranscripts: YoutubeTranscriptBackgroundRemoteInterface;
  auth: AuthBackgroundRemoteInterface;
  settings: SettingsBackgroundRemoteInterface;
  onboarding: OnboardingBackgroundRemoteInterface;
  twitter: TwitterBackgroundRemoteInterface;
  search: SearchBackgroundRemoteInterface;
  promptTemplates: PromptTemplatesBackgroundRemoteInterface;
  imageSupport: ImageSupportBackgroundRemoteInterface;
  entitlements: EntitlementsBackgroundRemoteInterface;
  errorHandling: ErrorHandlingBackgroundRemoteInterface;
  tagPicker: TagPickerBackgroundRemoteInterface;
  mediaTranscription: MediaTranscriptionBackgroundRemoteInterface;
  permissions: PermissionsBackgroundRemoteInterface;
  tutorial: TutorialBackgroundRemoteInterface;
  webExtension: WebExtensionBackgroundRemoteInterface;
  userProfile: UserProfileBackgroundRemoteInterface;
  libraryResources: LibraryResourcesBackgroundRemoteInterface;
  kindleImport: KindleImportBackgroundRemoteInterface;
  substackImport: SubstackImportBackgroundRemoteInterface;
  aiExecutions: AiExecutionsBackgroundRemoteInterface;
  /** @deprecated Legacy thread-storage RPC surface. */
  aiChat: AgentChatBackgroundRemoteInterface;
  dashboard: DashboardBackgroundRemoteInterface;
  inPageStandby: InPageStandbyBackgroundRemoteInterface;
  instagram: InstagramBackgroundRemoteInterface;
  searchPersistence: SearchPersistenceBackgroundRemoteInterface;
  searchPerformance: SearchPerformanceBackgroundRemoteInterface;
  globalUI: GlobalUIBackgroundRemoteInterface;
  kindleClippingsTool: KindleClippingsToolBackgroundRemoteInterface;
}

type BackgroundModule = Pick<
  // oxlint-disable-next-line typescript/no-explicit-any
  LogicWithRPC<any, any, any, any>,
  "initialize" | "cleanup" | "events" | "remoteInterface"
>;

type OnDemand<Implementation extends BackgroundModule> = Pick<
  Implementation,
  keyof BackgroundModule
> &
  Implementation["remoteInterface"];

export interface BackgroundModules extends CoreBackgroundModules {
  inPageStandby: InPageStandbyBackgroundLogic;
  substackImport: OnDemand<SubstackImportBackgroundLogic>;
}

export interface CoreBackgroundModules extends Record<
  string,
  BackgroundModule
> {
  pageInteractions: PageInteractionsBackgroundLogic;
  chatgptComposer: OnDemand<ChatGptComposerBackgroundLogic>;
  youtubeTranscripts: OnDemand<YoutubeTranscriptBackgroundLogic>;
  auth: AuthBackgroundLogic;
  settings: SettingsBackgroundLogic;
  onboarding: OnDemand<OnboardingBackgroundLogic> &
    Pick<OnboardingBackgroundLogic, "setupEasyExtReload">;
  twitter: OnDemand<TwitterBackgroundLogic>;
  mediaTranscription: OnDemand<MediaTranscriptionBackgroundLogic>;
  search: SearchBackgroundLogic;
  promptTemplates: OnDemand<PromptTemplatesBackgroundLogic>;
  imageSupport: OnDemand<ImageSupportBackgroundLogic>;
  entitlements: EntitlementsBackgroundLogic;
  errorHandling: ErrorHandlingBackgroundLogic;
  tagPicker: OnDemand<TagPickerBackgroundLogic>;
  permissions: PermissionsBackgroundLogic;
  tutorial: OnDemand<TutorialBackgroundLogic>;
  webExtension: OnDemand<WebExtensionBackgroundLogic>;
  userProfile: UserProfileBackgroundLogic;
  libraryResources: LibraryResourcesBackgroundLogic;
  kindleImport: OnDemand<KindleImportBackgroundLogic> &
    Pick<KindleImportBackgroundLogic, "refreshForCurrentUser">;
  aiExecutions: OnDemand<AiExecutionsBackgroundLogic>;
  /** @deprecated Legacy thread-storage RPC surface. */
  aiChat: OnDemand<AgentChatBackgroundLogic>;
  dashboard: DashboardBackgroundLogic;
  instagram: OnDemand<InstagramBackgroundLogic>;
  searchPersistence: SearchPersistenceBackgroundLogic;
  searchPerformance: SearchPerformanceBackgroundLogic;
  globalUI: GlobalUIBackgroundLogic;
  kindleClippingsTool: OnDemand<KindleClippingsToolBackgroundLogic>;
}
