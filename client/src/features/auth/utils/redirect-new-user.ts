import type { UserDoc } from "@app/common/features/users/types";
import { getNewUserLandingUrl } from "./new-user-onboarding-url";
import type { AuthOperationContext } from "./operation-context";

/** Sends the tab that a new user signed in from to the user's first page. */
export async function redirectNewUser(
  {
    isWebApp,
    extensionBrowser,
    logger,
  }: Pick<AuthOperationContext, "isWebApp" | "extensionBrowser" | "logger">,
  params: {
    isNewUser: boolean;
    tabId: number | undefined;
    user: UserDoc;
  },
): Promise<void> {
  if (!params.isNewUser) {
    return;
  }

  // Web auth surfaces resolve onboarding after refreshing the user doc.
  if (isWebApp) {
    return;
  }
  const tutorialUrl = getNewUserLandingUrl({
    onboardingPath: params.user.onboardingPath,
    search: typeof window === "undefined" ? "" : window.location.search,
  });
  const { tabId } = params;
  if (
    tabId != null &&
    extensionBrowser.hasTabs() &&
    extensionBrowser.hasTabMethod("update")
  ) {
    await extensionBrowser
      .updateTab(tabId, {
        url: tutorialUrl,
      })
      .catch((e) => {
        logger.error("Failed to redirect to tutorial", {
          error: e,
        });
      });
  }
}
