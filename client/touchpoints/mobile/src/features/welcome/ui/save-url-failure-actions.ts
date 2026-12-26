import { getJwtSubject } from "~/features/core/utils/jwt";
import type { WelcomeScreenContext } from "./welcome-screen-sessions";
import {
  getEffectiveNativeAuthSession,
  getNativeApiUrl,
} from "./native-session-values";
import { requestFeaturebaseJwtToken } from "./save-url-requests";
import { startNativeShareSaveRequest } from "./native-share-save";
import {
  buildFeaturebaseHelpUrl,
  createMobileSaveUrlTopUpRequestId,
  MOBILE_SAVE_URL_TOP_UP_SOURCE,
} from "../utils/save-url-request-values";

const getEffectiveTopUpAccount = (
  deps: Pick<WelcomeScreenContext, "services" | "globalLogic">,
) => {
  const session = getEffectiveNativeAuthSession(deps);
  return {
    apiUrl: getNativeApiUrl(deps),
    userId: session ? getJwtSubject(session.accessToken) : null,
  };
};

export const retryFailedSaveUrlRequest = (
  deps: Pick<
    WelcomeScreenContext,
    | "services"
    | "globalLogic"
    | "getInputs"
    | "getState"
    | "setState"
    | "getSignal"
    | "registerCleanup"
    | "runtime"
    | "save"
  >,
) => {
  const failureState = deps.getState().saveUrlRequestFailureState;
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
  deps: Pick<
    WelcomeScreenContext,
    | "services"
    | "globalLogic"
    | "getInputs"
    | "getState"
    | "setState"
    | "getSignal"
    | "registerCleanup"
    | "runtime"
    | "save"
  >,
): (() => Promise<void>) | null => {
  const failureState = deps.getState().saveUrlRequestFailureState;
  if (!failureState) {
    return null;
  }
  const requestId = createMobileSaveUrlTopUpRequestId();
  const initialAccount = getEffectiveTopUpAccount(deps);
  const url = failureState.url;
  const signal = deps.getSignal();
  const isStillCurrent = () => {
    if (signal.aborted) {
      return false;
    }
    if (deps.getState().saveUrlRequestFailureState !== failureState) {
      return false;
    }
    const currentAccount = getEffectiveTopUpAccount(deps);
    return (
      currentAccount.userId === initialAccount.userId &&
      currentAccount.apiUrl === initialAccount.apiUrl
    );
  };
  return async () => {
    try {
      if (initialAccount.userId) {
        await deps.services.revenuecat.syncUser(initialAccount.userId);
      }
      if (!isStillCurrent()) return;
      const result = await deps.services.revenuecat.presentUpgradeOffer({
        requestId,
        source: MOBILE_SAVE_URL_TOP_UP_SOURCE,
      });
      if (result.status === "purchased" || result.status === "restored") {
        if (!isStillCurrent() || !initialAccount.userId) return;
        await startNativeShareSaveRequest(deps, url);
      } else if (result.status === "error") {
        throw new Error(result.error ?? "RevenueCat offer could not be opened");
      }
    } catch (error) {
      deps.services.errorHandling.captureError(error, {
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
  deps: Pick<WelcomeScreenContext, "services" | "getInputs" | "getSignal">,
) => {
  const signal = deps.getSignal();
  try {
    const jwtToken = await requestFeaturebaseJwtToken();
    if (signal.aborted) return;
    await deps.services.nativeLinking.openUrl(
      buildFeaturebaseHelpUrl({
        jwtToken,
        theme: deps.getInputs().globalState.colorTheme,
      }),
    );
  } catch (error) {
    if (signal.aborted) return;
    deps.services.errorHandling.captureError(error, {
      context: "Failed to open mobile save URL support link",
      errorClass: "yellow",
    });
    throw error;
  }
};
