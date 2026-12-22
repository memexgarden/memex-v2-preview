import { getJwtSubject } from "~/utils/jwt";
import { MobileSharedPayloadItem } from "../utils/mobile-share-payload";
import type { ForwardedImageShare } from "./welcome-screen-state";
import { shouldRefreshNativeAuthSessionBeforeSave } from "./welcome-screen-helpers";
import type { WelcomeScreenDeps } from "./welcome-screen-sessions";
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

/** Image URL shares that are saved as images for the dashboard. */
export type ImageShareDeps = WelcomeScreenDeps<
  | "getInputs"
  | "getSignal"
  | "getState"
  | "globalLogic"
  | "registerCleanup"
  | "services"
  | "setState",
  "child" | "main" | "runtime" | "save" | "share"
>;

export async function completeSharedImageUrl(
  deps: ImageShareDeps,
  url: string,
  share: ForwardedImageShare,
): Promise<void> {
  // Resetting the share intent cancels its read. The upload still owns
  // the placeholder until it finishes or the destination changes.
  const signal = deps.base.getSignal();
  if (!isCurrentImageShare(deps, share)) {
    cancelSharedImage(deps, share);
    injectForwardedSharePayload(deps);
    return;
  }
  const userId = getImageShareAccountId(deps);
  let item: Extract<MobileSharedPayloadItem, { kind: "image" | "url" }>;
  try {
    item = await saveSharedImageUrlForDashboard(deps, url, share.id, share);
  } catch (error) {
    deps.base.services.errorHandling.captureError(error, {
      context: "mobile-share:image-url-save",
      errorClass: "yellow",
    });
    item = { kind: "url", value: url, placeholderId: share.id };
  }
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
}
export const saveSharedImageUrlForDashboard = async (
  deps: ImageShareDeps,
  url: string,
  placeholderId: string,
  share?: ForwardedImageShare,
): Promise<Extract<MobileSharedPayloadItem, { kind: "image" | "url" }>> => {
  const authSession = getEffectiveNativeAuthSession(deps.base);
  if (!authSession) {
    return { kind: "url", value: url, placeholderId };
  }

  const apiUrl = getNativeApiUrl(deps.base);
  const userId = getJwtSubject(authSession.accessToken);
  const saveAuthSession = shouldRefreshNativeAuthSessionBeforeSave(authSession)
    ? await refreshNativeSaveSession(deps, authSession)
    : authSession;
  if (
    getEffectiveNativeAuthSession(deps.base) !== saveAuthSession ||
    getNativeApiUrl(deps.base) !== apiUrl ||
    (share && !isCurrentImageShare(deps, share))
  ) {
    throw new Error("Your sign-in changed. Share the image again.");
  }

  const imageItem = await deps.base.services.welcomeCloud.saveSharedImageUrl({
    url,
    functionsUrl: getNativeFunctionsUrl(deps.base),
    publishableKey: getNativePublishableKey(deps.base),
    authSession: saveAuthSession,
  });

  const currentAuth = getEffectiveNativeAuthSession(deps.base);
  if (
    !currentAuth ||
    getJwtSubject(currentAuth.accessToken) !== userId ||
    getNativeApiUrl(deps.base) !== apiUrl
  ) {
    throw new Error("Your sign-in changed. Share the image again.");
  }

  if (!imageItem) {
    return { kind: "url", value: url, placeholderId };
  }

  return {
    ...imageItem,
    placeholderId,
  };
};
