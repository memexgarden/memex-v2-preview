import { getJwtSubject } from "~/features/core/utils/jwt";
import {
  buildMobileSharedPayload,
  MobileSharedPayloadItem,
} from "../utils/mobile-share-payload";
import { buildOriginGuardedScript } from "../utils/web-view-injected-scripts";
import { createMobileSaveUrlRequestId } from "../utils/save-url-request-values";
import type {
  WelcomeScreenState,
  ForwardedImageShare,
} from "./welcome-screen-state";
import type { WelcomeScreenContext } from "./welcome-screen-sessions";
import {
  getEffectiveNativeAuthSession,
  getMobileDashboardUrl,
  getNativeApiUrl,
} from "./native-session-values";

// Preload and load-end injection must agree on the photo recipient. The
// dashboard treats a change of recipient as a different import.
function deliveryNonce(
  { share }: Pick<WelcomeScreenContext, "share">,
  state: Readonly<WelcomeScreenState>,
) {
  if (
    !share.forwardedImageShare &&
    state.forwardedShareItems.some(
      (item) =>
        item.kind === "image" &&
        (!item.recipientUserId ||
          item.recipientUserId !== share.shareAccountId),
    )
  )
    return undefined;
  return state.forwardedShareNonce;
}

export const injectForwardedSharePayload = (
  deps: Pick<
    WelcomeScreenContext,
    "services" | "getInputs" | "getState" | "setState" | "share"
  >,
) => {
  const forwardedImageShare = deps.share.forwardedImageShare;
  if (forwardedImageShare && !isCurrentImageShare(deps, forwardedImageShare)) {
    if (
      deps
        .getState()
        .forwardedShareItems.some(
          (item) => item.kind === "image-placeholder",
        ) ||
      deps.share.lastInjectedShareNonce !== deps.getState().forwardedShareNonce
    ) {
      cancelSharedImage(deps, forwardedImageShare);
    } else {
      forwardSharedItems(deps, []);
    }
  }
  const webView = deps.getInputs().webViewRef.current;
  if (!deps.getState().isWebViewLoaded || !webView) {
    return;
  }
  const nonce = deliveryNonce(deps, deps.getState());
  const items: MobileSharedPayloadItem[] = [
    ...deps.share.cancelledImageShareIds,
  ].map((id) => ({ kind: "image-cancelled", id }));
  if (nonce && deps.share.lastInjectedShareNonce !== nonce) {
    items.push(...deps.getState().forwardedShareItems);
  }
  const payload = buildMobileSharedPayload({ items, shareNonce: nonce });
  if (!payload) {
    return;
  }
  // Only a Memex page gets the shared items, never another site.
  webView.injectJavaScript(
    buildOriginGuardedScript(
      new URL(getMobileDashboardUrl(deps)).origin,
      deps
        .getInputs()
        .background.welcome.buildWebViewSharePayloadStorageScript({
          sharedPayload: payload,
        }),
    ),
  );
  deps.share.lastInjectedShareNonce = nonce ?? null;
  deps.share.cancelledImageShareIds.clear();
};
export function getForwardedSharePayload(
  deps: Pick<WelcomeScreenContext, "services" | "share">,
  state: Readonly<WelcomeScreenState>,
) {
  if (
    deps.share.forwardedImageShare &&
    !isCurrentImageShare(deps, deps.share.forwardedImageShare)
  ) {
    return null;
  }
  const nonce = deliveryNonce(deps, state);
  if (!nonce) return null;
  return buildMobileSharedPayload({
    items: state.forwardedShareItems,
    shareNonce: nonce,
  });
}
export const forwardSharedItems = (
  deps: Pick<WelcomeScreenContext, "setState" | "share">,
  sharedItems: MobileSharedPayloadItem[],
  imageShare: ForwardedImageShare | null = null,
) => {
  deps.share.forwardedImageShare = imageShare;
  deps.setState({
    forwardedShareItems: sharedItems,
    forwardedShareNonce: createMobileSaveUrlRequestId(),
  });
};
export function getImageShareAccountId(
  deps: Pick<WelcomeScreenContext, "services" | "globalLogic">,
): string | null {
  const session = getEffectiveNativeAuthSession(deps);
  return session ? getJwtSubject(session.accessToken) : null;
}
export function isCurrentImageShare(
  deps: Pick<WelcomeScreenContext, "services" | "share">,
  share: ForwardedImageShare,
): boolean {
  return (
    !share.cancelled &&
    share.apiUrl === getNativeApiUrl(deps) &&
    share.accountGeneration === deps.share.shareAccountGeneration
  );
}
export function cancelSharedImage(
  deps: Pick<WelcomeScreenContext, "setState" | "share">,
  share: ForwardedImageShare,
): void {
  if (share.cancelled) return;
  share.cancelled = true;
  deps.share.cancelledImageShareIds.add(share.id);
  if (deps.share.forwardedImageShare === share) {
    forwardSharedItems(deps, []);
  }
}
