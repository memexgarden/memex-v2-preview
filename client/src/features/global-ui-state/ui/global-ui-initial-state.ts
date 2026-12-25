import type { ExtGlobalUIState } from "../types";
import type { ExtUIProps } from "./global-ui-logic-types";
import {
  DEFAULT_UI_THEME_PREFERENCE,
  resolveUIThemePreference,
} from "@/features/ui-theme/utils/ui-theme-bootstrap";
import {
  getBrowserDeviceInfoSnapshot,
  getDefaultBrowserDeviceInfo,
} from "@/features/core/utils/device-info";
import { getInactiveTwitterBotDashboardViewerState } from "@/features/twitter-bot/types";

export function getBaseGlobalUIInitialState(
  props: ExtUIProps,
): ExtGlobalUIState {
  const deviceInfo =
    typeof window === "undefined"
      ? getDefaultBrowserDeviceInfo()
      : getBrowserDeviceInfoSnapshot();
  const initialThemePreference =
    props.disableSystemThemeDetection &&
    (props.initialThemePreference ?? DEFAULT_UI_THEME_PREFERENCE) === "system"
      ? (props.initialTheme ?? "dark")
      : (props.initialThemePreference ?? DEFAULT_UI_THEME_PREFERENCE);

  const initialState = {
    overlayIds: [],
    loadState: "pristine",
    loadError: null,
    colorTheme:
      props.initialTheme ??
      resolveUIThemePreference(initialThemePreference, {
        disableSystemThemeDetection: props.disableSystemThemeDetection,
        fallbackTheme: props.initialTheme ?? "dark",
      }),
    colorThemePreference: initialThemePreference,
    user: null,
    hasAuthSession: null,
    accountChangeCount: 0,
    currentUserPublicProfileLoadState: "pristine",
    currentUserPublicProfileLoadError: null,
    saveContentBulkImportPollState: "pristine",
    saveContentBulkImportPollError: null,
    restoreSaveContentBulkImportProgressState: "pristine",
    restoreSaveContentBulkImportProgressError: null,
    deviceInfo,
    currentContentEntity: undefined,
    referencesByContentEntityId: {},
    publicTokenByContentEntityId: {},
    notesLoadStateByContentEntityId: {},
    publicUserProfilesById: {},
    contentEntities: {},
    savingContentEntityIds: {},
    contentProcessingByEntityId: {},
    activeEditorId: undefined,
    lastActiveEditorId: undefined,
    newVersion: undefined,
    isMobile:
      deviceInfo.isMobileAppWebView === true
        ? deviceInfo.presentation === "touch"
        : deviceInfo.viewportWidth <= 600,
    extensionInvalidated: false,
    showPermissionRequest: false,
    searchViewMode: "list",
    isTutorialDomain: props.isTutorialDomain ?? false,
    pendingSearchEntries: {},
    visitedSharedLinks: [],
    saveContentBulkImportProgress: null,
    optimisticSavedContentEntityIds: new Set(),
    pendingDeleteContentEntityId: undefined,
    showDeletePageConfirmation: false,
    deletePageState: "pristine",
    twitterBotDashboardViewer: getInactiveTwitterBotDashboardViewerState(),
    twitterClaimDashboardNotice: null,
    pageReadyForStorageOps: false,
  } satisfies ExtGlobalUIState;
  return initialState;
}
