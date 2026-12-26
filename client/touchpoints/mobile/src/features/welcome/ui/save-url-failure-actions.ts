import { Effect } from "effect";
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

// The store and browser can reject an accepted request after the screen closes.
const reportActionFailure =
  (
    errorHandling: WelcomeScreenContext["services"]["errorHandling"],
    context: string,
  ) =>
  (error: unknown) =>
    Effect.sync(() =>
      errorHandling.captureError(error, { context, errorClass: "yellow" }),
    );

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
): (() => Effect.Effect<void, unknown>) | null => {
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
  // The store cannot cancel an open offer. Keep observing late failures and
  // let an accepted save finish, but recheck ownership before each next step.
  return () =>
    Effect.gen(function* () {
      const { userId } = initialAccount;
      if (userId) {
        yield* Effect.tryPromise({
          try: () => deps.services.revenuecat.syncUser(userId),
          catch: (error) => error,
        });
      }
      if (!isStillCurrent()) return;
      const result = yield* Effect.tryPromise({
        try: () =>
          deps.services.revenuecat.presentUpgradeOffer({
            requestId,
            source: MOBILE_SAVE_URL_TOP_UP_SOURCE,
          }),
        catch: (error) => error,
      });
      if (result.status === "purchased" || result.status === "restored") {
        if (!isStillCurrent() || !userId) return;
        yield* Effect.tryPromise({
          try: () => startNativeShareSaveRequest(deps, url),
          catch: (error) => error,
        });
      } else if (result.status === "error") {
        return yield* Effect.fail(
          new Error(result.error ?? "RevenueCat offer could not be opened"),
        );
      }
    }).pipe(
      Effect.tapError(
        reportActionFailure(
          deps.services.errorHandling,
          "Failed to open RevenueCat offer from mobile save URL credit blocker",
        ),
      ),
      Effect.uninterruptible,
    );
};
/** Opens the support page of the failed save, signed in with a Featurebase JWT. */
export const runSaveUrlSupportTask = (
  deps: Pick<WelcomeScreenContext, "services" | "getInputs" | "getSignal">,
) => {
  const signal = deps.getSignal();
  const report = reportActionFailure(
    deps.services.errorHandling,
    "Failed to open mobile save URL support link",
  );
  return Effect.gen(function* () {
    const jwtToken = yield* Effect.tryPromise({
      try: requestFeaturebaseJwtToken,
      catch: (error) => error,
    }).pipe(Effect.tapError(report));
    if (signal.aborted) return;
    yield* Effect.tryPromise({
      try: () =>
        deps.services.nativeLinking.openUrl(
          buildFeaturebaseHelpUrl({
            jwtToken,
            theme: deps.getInputs().globalState.colorTheme,
          }),
        ),
      catch: (error) => error,
    }).pipe(Effect.tapError(report), Effect.uninterruptible);
  });
};
