import type { ExternalCurrentPage, ExtGlobalUIState } from "../types";
import type { UserDoc } from "@app/common/features/users/types";
import type { OnboardingPathDoc } from "@app/common/features/onboarding/types";
import type { GlobalUIPartDeps } from "./global-ui-host";

type GlobalUIHostUpdatesControllerDeps = Pick<
  GlobalUIPartDeps,
  "getState" | "setSharedState"
>;

/**
 * Applies the state updates that the host app sends: the auth and onboarding
 * state, the display state, the external current page, the Kindle import
 * prompts and the Twitter notices.
 */
export class GlobalUIHostUpdatesController {
  constructor(private readonly deps: GlobalUIHostUpdatesControllerDeps) {}

  private get state() {
    return this.deps.getState();
  }

  private externalCurrentPage: ExternalCurrentPage | null = null;

  /** Set by a host whose own document is not the page the UI works on. */
  setExternalCurrentPage = (page: ExternalCurrentPage | null): void => {
    this.externalCurrentPage = page;
  };

  getExternalCurrentPage = (): ExternalCurrentPage | null => {
    return this.externalCurrentPage;
  };

  setCurrentUser = (user: ExtGlobalUIState["user"]): void => {
    this.deps.setSharedState({ user });
  };

  acceptAuthenticatedUser = (
    user: NonNullable<ExtGlobalUIState["user"]>,
  ): void => {
    this.deps.setSharedState({ user, hasAuthSession: true });
  };

  markAuthReady = (): void => {
    this.deps.setSharedState({ loadState: "success", loadError: null });
  };

  setColorTheme = (colorTheme: ExtGlobalUIState["colorTheme"]): void => {
    this.deps.setSharedState({ colorTheme });
  };

  attachShadowRoot = (shadowRoot: ShadowRoot): void => {
    this.deps.setSharedState({ shadowRoot });
  };

  setPermissionRequestVisible = (showPermissionRequest: boolean): void => {
    this.deps.setSharedState({ showPermissionRequest });
  };

  setSidebarOpen = (isSidebarOpen: boolean): void => {
    this.deps.setSharedState({ isSidebarOpen });
  };

  setCurrentContentEntity = (
    currentContentEntity: ExtGlobalUIState["currentContentEntity"],
  ): void => {
    this.deps.setSharedState({ currentContentEntity });
  };

  applyHostColorTheme = (colorTheme: ExtGlobalUIState["colorTheme"]): void => {
    this.deps.setSharedState({ colorTheme, colorThemePreference: colorTheme });
  };

  showKindleImportLoginComplete = (
    kindleImportLoginCompleteOverlay: NonNullable<
      ExtGlobalUIState["kindleImportLoginCompleteOverlay"]
    >,
  ): void => {
    this.deps.setSharedState({
      kindleImportLoginCompleteOverlay,
      kindleImportNotebookSyncButton: null,
    });
  };

  showKindleImportNotebookSyncButton = (
    kindleImportNotebookSyncButton: NonNullable<
      ExtGlobalUIState["kindleImportNotebookSyncButton"]
    >,
  ): void => {
    this.deps.setSharedState({
      kindleImportNotebookSyncButton,
      kindleImportLoginCompleteOverlay: null,
    });
  };

  dismissKindleImportLoginComplete = (): void => {
    this.deps.setSharedState({ kindleImportLoginCompleteOverlay: null });
  };

  setTwitterBotDashboardViewer = (
    twitterBotDashboardViewer: ExtGlobalUIState["twitterBotDashboardViewer"],
  ): void => {
    this.deps.setSharedState({ twitterBotDashboardViewer });
  };

  completeWebsiteAuthentication = (
    user: UserDoc,
    entitlements: UserDoc["entitlements"] | null,
  ): void => {
    this.deps.setSharedState({
      user: { ...user, entitlements: entitlements ?? undefined },
      hasAuthSession: true,
    });
  };

  setTwitterClaimDashboardNotice = (
    twitterClaimDashboardNotice: ExtGlobalUIState["twitterClaimDashboardNotice"],
  ): void => {
    this.deps.setSharedState({ twitterClaimDashboardNotice });
  };

  markWebsiteAuthenticated = (): void => {
    this.deps.setSharedState({ hasAuthSession: true });
  };

  applyPricingOnboardingCompletion = (result: {
    path: NonNullable<UserDoc["onboardingPath"]>;
    entitlements: UserDoc["entitlements"];
  }): void => {
    if (!this.state.user) return;
    this.deps.setSharedState({
      user: {
        ...this.state.user,
        onboardingPath: result.path,
        entitlements: result.entitlements,
      },
    });
  };

  setVisitedSharedLinks = (
    visitedSharedLinks: ExtGlobalUIState["visitedSharedLinks"],
  ): void => {
    this.deps.setSharedState({ visitedSharedLinks });
  };

  updateOnboardingPath = (onboardingPath: OnboardingPathDoc): void => {
    if (!this.state.user) return;
    this.deps.setSharedState({ user: { ...this.state.user, onboardingPath } });
  };

  applyTrackedOnboardingPath = (
    onboardingPath: OnboardingPathDoc | null,
  ): void => {
    if (!onboardingPath || !this.state.user) {
      return;
    }

    this.deps.setSharedState({
      user: {
        ...this.state.user,
        onboardingPath,
      },
    });
  };
}
