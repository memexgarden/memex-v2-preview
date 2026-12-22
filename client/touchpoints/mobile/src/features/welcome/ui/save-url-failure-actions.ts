import type { WelcomeScreenDeps } from "./welcome-screen-sessions";
import { requestFeaturebaseJwtToken } from "./save-url-requests";
import { startNativeShareSaveRequest } from "./native-share-save";
import {
  buildFeaturebaseHelpUrl,
  createMobileSaveUrlTopUpRequestId,
  MOBILE_SAVE_URL_TOP_UP_SOURCE,
} from "../utils/save-url-request-values";

/** The actions of the save failure view: retry, credit top-up and support. */
export type SaveUrlFailureActionsDeps = WelcomeScreenDeps<
  | "getInputs"
  | "getSignal"
  | "getState"
  | "globalLogic"
  | "registerCleanup"
  | "services"
  | "setState",
  "auth" | "child" | "main" | "runtime" | "save" | "share"
>;

export const retryFailedSaveUrlRequest = (deps: SaveUrlFailureActionsDeps) => {
  const failureState = deps.base.getState().saveUrlRequestFailureState;
  if (!failureState) {
    return;
  }
  void startNativeShareSaveRequest(deps, failureState.url);
};
/**
 * The credit top-up task of the failed save, or null when no save failed.
 * The request ID, user, URL and signal are read when the task is made.
 */
export const createSaveUrlTopUpTask = (
  deps: SaveUrlFailureActionsDeps,
): (() => Promise<void>) | null => {
  const failureState = deps.base.getState().saveUrlRequestFailureState;
  if (!failureState) {
    return null;
  }
  const requestId = createMobileSaveUrlTopUpRequestId();
  const userId = deps.base.globalLogic.plugins.auth.state.currentUserId;
  const url = failureState.url;
  const signal = deps.base.getSignal();
  return async () => {
    try {
      if (userId) {
        await deps.base.services.revenuecat.syncUser(userId);
      }
      if (signal.aborted) return;
      const result = await deps.base.services.revenuecat.presentUpgradeOffer({
        requestId,
        source: MOBILE_SAVE_URL_TOP_UP_SOURCE,
      });
      if (result.status === "purchased" || result.status === "restored") {
        await startNativeShareSaveRequest(deps, url);
      } else if (result.status === "error") {
        throw new Error(result.error ?? "RevenueCat offer could not be opened");
      }
    } catch (error) {
      deps.base.services.errorHandling.captureError(error, {
        context:
          "Failed to open RevenueCat offer from mobile save URL credit blocker",
        errorClass: "yellow",
      });
      throw error;
    }
  };
};
/** Opens the support page of the failed save, signed in with a Featurebase JWT. */
export const runSaveUrlSupportTask = async (
  deps: SaveUrlFailureActionsDeps,
) => {
  const signal = deps.base.getSignal();
  try {
    const jwtToken = await requestFeaturebaseJwtToken(deps);
    if (signal.aborted) return;
    await deps.base.services.nativeLinking.openUrl(
      buildFeaturebaseHelpUrl({
        jwtToken,
        theme: deps.base.getInputs().globalState.colorTheme,
      }),
    );
  } catch (error) {
    if (signal.aborted) return;
    deps.base.services.errorHandling.captureError(error, {
      context: "Failed to open mobile save URL support link",
      errorClass: "yellow",
    });
    throw error;
  }
};
