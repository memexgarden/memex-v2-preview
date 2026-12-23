import type { TaskState } from "@app/common/features/core/logic/logic";
import type { SaveContentBulkImportProgressItem } from "@app/common/features/page-interactions/handlers/types";
import type {
  ContentEntity,
  ContentEntityReference,
  ContentType,
} from "@app/common/features/page-interactions/types";
import type { LogicStateStore } from "@app/common/features/core/logic/use-logic-state";
import type { FeedSaveNotificationRequest } from "@/features/core/live/ui/types";
import type { GlobalUIOptimisticAnnotationEntity as OptimisticAnnotationEntity } from "./storage/types";
import type { VisitedSharedLinkListItem } from "@app/common/features/sharing/types";
import type { PublicUserProfile } from "@app/common/features/users/handlers/types";
import type { UserDoc } from "@app/common/features/users/types";
import type { PageInteractionsBackgroundRemoteInterface } from "@/features/page-interactions/logic/types";
import type { PageContent } from "@/features/page-interactions/types";
import type { TwitterBotDashboardViewerState } from "@/features/twitter-bot/types";
import type { BrowserDeviceInfo } from "@/features/core/utils/device-info";
import type { TwitterClaimDashboardNotice } from "@/features/auth/types";
import type { UIThemePreference } from "@/features/ui-theme/utils/ui-theme-bootstrap";

export type ContentScriptLoadReader = LogicStateStore<{ loadState: TaskState }>;

export type CachedContentEntity = (
  ContentEntity | OptimisticAnnotationEntity
) & { unsaved?: boolean };

export type SaveNotificationState =
  | {
      type:
        | "image"
        | "tweet"
        | "tiktok"
        | "instagram"
        | "facebook"
        | "youtubeShorts"
        | "linkedin"
        | "reddit";
      status: "saving" | "success" | "error";
      saveRequest?: FeedSaveNotificationRequest;
      closing?: boolean;
    }
  | {
      type: "highlightTooltip";
      status: "enabled" | "disabled";
      closing?: boolean;
    }
  | {
      type: "lowCredits";
      status: "reminder";
      creditsLeft: number;
      closing?: boolean;
    };

export interface SaveNotificationTagPickerState {
  requestId: string;
  selectedTagIds: string[];
  pendingTagIds: string[];
  saving: boolean;
}

export interface NormalizedContentReferences {
  contentEntityIds: ContentEntityReference[];
  tagIds: string[];
  relationshipCounts?: {
    replyCount: number;
    quoteCount: number;
  };
}

export interface ExtGlobalUIState {
  overlayIds: readonly string[];
  loadState: TaskState;
  loadError: string | null;
  colorTheme: "light" | "dark";
  colorThemePreference: UIThemePreference;
  user: UserDoc | null;
  hasAuthSession: boolean | null;
  currentUserPublicProfileLoadState: TaskState;
  currentUserPublicProfileLoadError: string | null;
  saveContentBulkImportPollState: TaskState;
  saveContentBulkImportPollError: string | null;
  restoreSaveContentBulkImportProgressState: TaskState;
  restoreSaveContentBulkImportProgressError: string | null;
  isMobile: boolean;
  deviceInfo: BrowserDeviceInfo;
  currentContentEntity?: ContentEntity["id"];
  referencesByContentEntityId: {
    [contentEntityId: string]: NormalizedContentReferences;
  };
  publicTokenByContentEntityId: Record<string, string>;
  notesLoadStateByContentEntityId: {
    [contentEntityId: string]: TaskState;
  };
  publicUserProfilesById: Record<string, PublicUserProfile>;
  contentEntities: {
    [contentId: string]: CachedContentEntity;
  };
  savingContentEntityIds: Record<string, true>;
  contentProcessingByEntityId: Record<string, ContentProcessingJobStatus>;
  activeEditorId?: string;
  lastActiveEditorId?: string;
  initialTheme?: "light" | "dark";
  initialThemePreference?: UIThemePreference;
  newVersion?: string;
  extensionInvalidated?: boolean;
  showPermissionRequest?: boolean;
  isSidebarOpen?: boolean;
  shadowRoot?: ShadowRoot;
  kindleImportLoginCompleteOverlay?: {
    displayMode?: "onboarding" | "popup";
    lastSyncAt?: string | null;
    marketplaceDomain?: string;
  } | null;
  kindleImportNotebookSyncButton?: {
    lastSyncAt?: string | null;
    marketplaceDomain?: string;
    status?: "pristine" | "running" | "success" | "error";
    syncsPerDay: number;
  } | null;
  searchViewMode: "list" | "grid";
  isTutorialDomain: boolean;
  pendingSearchEntries: Record<string, PendingSearchEntry>;
  visitedSharedLinks: VisitedSharedLinkListItem[];
  saveContentBulkImportProgress: SaveContentBulkImportProgressState | null;
  saveNotification?: SaveNotificationState;
  saveNotificationTagPicker?: SaveNotificationTagPickerState;
  optimisticSavedContentEntityIds: Set<string>;
  pendingDeleteContentEntityId?: string;
  showDeletePageConfirmation: boolean;
  deletePageState: "pristine" | "running" | "error";
  twitterBotDashboardViewer?: TwitterBotDashboardViewerState;
  twitterClaimDashboardNotice: TwitterClaimDashboardNotice | null;
  /** null while the extension resolves the page, then the personal count until its notes arrive. */
  initialPersonalNoteCount?: number | null;
  pageReadyForStorageOps: boolean;
}

export type ContentProcessingJobStatus = NonNullable<
  Awaited<
    ReturnType<
      PageInteractionsBackgroundRemoteInterface["getContentProcessingJobStatus"]
    >
  >
>;

/**
 * The page the UI works on when it runs next to that page instead of in it:
 * the mobile sidebar view, whose own document is a Memex page. Its URL and
 * title come from the app. Its content comes from the page and is untrusted.
 */
export interface ExternalCurrentPage {
  readonly url: string;
  readonly title: string;
  /** The page's content as the page last sent it, or null. */
  getLatestPageContent(): PageContent | null;
  /** Saves the current page with the page's content. */
  saveCurrentPage(): Promise<void>;
}

export type { BaseGlobalUILogic } from "./ui/base-global-ui-logic";
export type {
  ExtUIDependencies,
  ExtUIRemoteInterface,
  ExtUIPlugins,
} from "./ui/global-ui-logic-types";
export type { FullScreenOverlayGlobalLogic } from "./ui/full-screen-overlay/logic";

export type GlobalUIReader =
  import("@/features/core/live/ui/types").BaseGlobalUILogicType["reader"];

export type SaveContentBulkImportProgressListItem = {
  processingRequestId: string;
  url: string;
  status: SaveContentBulkImportProgressItem["status"];
  contentEntityId?: string;
  error?: string;
  entityFetched?: boolean;
};

export type SaveContentBulkImportProgressTrigger = "add-content" | "search-bar";

export type SaveContentBulkImportProgressJob = {
  id: string;
  trigger: SaveContentBulkImportProgressTrigger;
  items: SaveContentBulkImportProgressListItem[];
  tagIds: string[];
  isExpanded: boolean;
  pollState: TaskState;
  errorMessage?: string;
  createdAt: number;
};

export type SaveContentBulkImportProgressState = {
  jobs: SaveContentBulkImportProgressJob[];
};

/** Whether an import that this trigger started has items that are not settled. */
export function isBulkImportRunning(
  progress: SaveContentBulkImportProgressState | null | undefined,
  trigger: SaveContentBulkImportProgressTrigger,
): boolean {
  return (
    progress?.jobs.some(
      (job) =>
        job.trigger === trigger &&
        job.items.some(
          (item) => item.status === "queued" || item.status === "running",
        ),
    ) === true
  );
}

export interface PendingSearchEntry {
  url: string;
  loadState: TaskState;
  errorMessage?: string;
  contentType?: ContentType;
  tagIds?: string[];
  createdAt?: number;
  failedUrlInboxEntryId?: string;
}

export type FullScreenOverlayState = {
  type: string;
  props?: Record<string, unknown>;
  portalContainer?: "shadow-root" | "document-body";
  isClickThrough?: boolean;
  dismissible?: boolean;
  closing?: boolean;
  lockScroll?: boolean;
} | null;

export interface FullScreenOverlayStoreContract {
  getSnapshot(): FullScreenOverlayState;
  subscribe(listener: () => void): () => void;
}

export type { ContentScriptGlobalUILogic } from "./ui/content-script-global-ui-logic";
