import { Cause, Effect } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import { getJwtSubject } from "~/features/core/utils/jwt";
import { MobileSharedPayloadItem } from "../utils/mobile-share-payload";
import type { ForwardedImageShare } from "./welcome-screen-state";
import { shouldRefreshNativeAuthSessionBeforeSave } from "./welcome-screen-helpers";
import type { WelcomeScreenContext } from "./welcome-screen-sessions";
import {
  getEffectiveNativeAuthSession,
  getNativeApiUrl,
  getNativeFunctionsUrl,
  getNativePublishableKey,
} from "./native-session-values";
import { refreshNativeSaveSession } from "./save-url-requests";
import {
  cancelSharedImage,
  forwardSharedItems,
  getImageShareAccountId,
  injectForwardedSharePayload,
  isCurrentImageShare,
} from "./forwarded-share-payload";

export function completeSharedImageUrl(
  deps: Pick<
    WelcomeScreenContext,
    | "services"
    | "globalLogic"
    | "getInputs"
    | "getState"
    | "setState"
    | "getSignal"
    | "share"
  >,
  url: string,
  share: ForwardedImageShare,
): Promise<void> {
  // Resetting the share intent cancels its read. The upload still owns
  // the placeholder until it finishes or the destination changes.
  const signal = deps.getSignal();
  return runBoundaryEffect(
    Effect.gen(function* () {
      if (!isCurrentImageShare(deps, share)) {
        cancelSharedImage(deps, share);
        injectForwardedSharePayload(deps);
        return;
      }
      const userId = getImageShareAccountId(deps);
      const item = yield* saveSharedImageUrlForDashboard(deps, url, share);
      if (signal.aborted) return;
      if (!isCurrentImageShare(deps, share)) {
        cancelSharedImage(deps, share);
        injectForwardedSharePayload(deps);
        return;
      }
      forwardSharedItems(
        deps,
        [{ ...item, recipientUserId: userId ?? undefined }],
        share,
      );
    }),
  );
}

type ImageResult = Extract<MobileSharedPayloadItem, { kind: "image" | "url" }>;

// The accepted upload owns refresh and error reporting even after the screen closes.
const saveSharedImageUrlForDashboard = (
  deps: Pick<WelcomeScreenContext, "services" | "globalLogic" | "share">,
  url: string,
  share: ForwardedImageShare,
): Effect.Effect<ImageResult> => {
  const placeholderId = share.id;
  const link: ImageResult = { kind: "url", value: url, placeholderId };
  return Effect.gen(function* () {
    const authSession = getEffectiveNativeAuthSession(deps);
    if (!authSession) {
      return link;
    }

    const apiUrl = getNativeApiUrl(deps);
    const userId = getJwtSubject(authSession.accessToken);
    const saveAuthSession = shouldRefreshNativeAuthSessionBeforeSave(
      authSession,
    )
      ? yield* Effect.tryPromise({
          try: () => refreshNativeSaveSession(deps, authSession),
          catch: (error) => error,
        })
      : authSession;
    if (
      getEffectiveNativeAuthSession(deps) !== saveAuthSession ||
      getNativeApiUrl(deps) !== apiUrl ||
      !isCurrentImageShare(deps, share)
    ) {
      return yield* Effect.fail(
        new Error("Your sign-in changed. Share the image again."),
      );
    }

    const imageItem = yield* Effect.tryPromise({
      try: () =>
        deps.services.welcomeCloud.saveSharedImageUrl({
          url,
          functionsUrl: getNativeFunctionsUrl(deps),
          publishableKey: getNativePublishableKey(deps),
          authSession: saveAuthSession,
        }),
      catch: (error) => error,
    });

    const currentAuth = getEffectiveNativeAuthSession(deps);
    if (
      !currentAuth ||
      getJwtSubject(currentAuth.accessToken) !== userId ||
      getNativeApiUrl(deps) !== apiUrl
    ) {
      return yield* Effect.fail(
        new Error("Your sign-in changed. Share the image again."),
      );
    }

    return imageItem ? { ...imageItem, placeholderId } : link;
  }).pipe(
    Effect.catchCause((cause) => {
      if (Cause.hasInterruptsOnly(cause)) return Effect.interrupt;
      return Effect.sync(() => {
        deps.services.errorHandling.captureError(Cause.squash(cause), {
          context: "mobile-share:image-url-save",
          errorClass: "yellow",
        });
        return link;
      });
    }),
    Effect.uninterruptible,
  );
};
