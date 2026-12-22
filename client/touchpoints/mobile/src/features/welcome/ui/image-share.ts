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

export async function completeSharedImageUrl(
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
    deps.services.errorHandling.captureError(error, {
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
const saveSharedImageUrlForDashboard = async (
  deps: Pick<WelcomeScreenContext, "services" | "globalLogic" | "share">,
  url: string,
  placeholderId: string,
  share?: ForwardedImageShare,
): Promise<Extract<MobileSharedPayloadItem, { kind: "image" | "url" }>> => {
  const authSession = getEffectiveNativeAuthSession(deps);
  if (!authSession) {
    return { kind: "url", value: url, placeholderId };
  }

  const apiUrl = getNativeApiUrl(deps);
  const userId = getJwtSubject(authSession.accessToken);
  const saveAuthSession = shouldRefreshNativeAuthSessionBeforeSave(authSession)
    ? await refreshNativeSaveSession(deps, authSession)
    : authSession;
  if (
    getEffectiveNativeAuthSession(deps) !== saveAuthSession ||
    getNativeApiUrl(deps) !== apiUrl ||
    (share && !isCurrentImageShare(deps, share))
  ) {
    throw new Error("Your sign-in changed. Share the image again.");
  }

  const imageItem = await deps.services.welcomeCloud.saveSharedImageUrl({
    url,
    functionsUrl: getNativeFunctionsUrl(deps),
    publishableKey: getNativePublishableKey(deps),
    authSession: saveAuthSession,
  });

  const currentAuth = getEffectiveNativeAuthSession(deps);
  if (
    !currentAuth ||
    getJwtSubject(currentAuth.accessToken) !== userId ||
    getNativeApiUrl(deps) !== apiUrl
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
