import type { LoggerServiceInterface } from "@app/common/features/core/services/types";
import type { LibraryResourceSnapshot } from "@app/common/features/library-resources/types";
import type { OnboardingSubstepId } from "@app/common/features/onboarding/types";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import type { BrowserLocationServiceInterface } from "@/features/settings/services/types";
import type { PageInteractionsBackgroundRemoteInterface } from "@/features/page-interactions/logic/types";
import type { TagPickerBackgroundRemoteInterface } from "@/features/tag-picker/types";
import type { ExtUIEvent } from "@/features/core/live/ui/types";

interface TagsGlobalLogicPluginGlobalState {
  user?: { id: string } | null;
  currentContentEntity?: string;
  contentEntities: Record<string, ContentEntity>;
}

type TagsPluginEvent = Extract<
  ExtUIEvent,
  | { type: "__deprecated_currentContentEntityUpdated" }
  | { type: "onboarding_completeSubsteps" }
  | { type: "showError" }
>;

type TagsPageInteractions = Pick<
  PageInteractionsBackgroundRemoteInterface,
  | "addTagRelationship"
  | "createNewTag"
  | "deleteTag"
  | "getTagEntities"
  | "removeTagFromContentEntity"
  | "renameTag"
  | "updateTag"
>;

type TagsFolderOperations = Pick<
  TagPickerBackgroundRemoteInterface,
  | "addViewToFolder"
  | "createFolder"
  | "deleteFolder"
  | "removeFolderMember"
  | "renameFolder"
  | "reorderFolderChild"
  | "searchUserTags"
>;

export interface TagsGlobalLogicPluginDependencies {
  logger: LoggerServiceInterface;
  getContentIdForUrl(url: string): string;
  resolveTagOnboardingSubstep(url: string): OnboardingSubstepId | null;
  getGlobalState(): Readonly<TagsGlobalLogicPluginGlobalState>;
  setContentEntities(
    contentEntities: TagsGlobalLogicPluginGlobalState["contentEntities"],
  ): void;
  withTabBlocking<T>(process: () => Promise<T>): Promise<T>;
  loadLibraryResourcesIntoGlobalCache: (options?: {
    force?: boolean;
    requireFullTags?: boolean;
  }) => Promise<LibraryResourceSnapshot>;
  isActionAllowed: (options?: { showPricingModal?: boolean }) => boolean;
  isExtensionContextInvalid(): boolean;
  browserLocation: BrowserLocationServiceInterface;
  pageInteractions: TagsPageInteractions;
  folders: TagsFolderOperations;
  captureError?: (
    error: unknown,
    context: string,
    errorClass?: "yellow" | "red",
  ) => void;
  events: {
    emitDetached(event: TagsPluginEvent): void;
  };
}
