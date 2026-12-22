import { getJwtSubject } from "~/utils/jwt";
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
import type { WelcomeScreenDeps } from "./welcome-screen-sessions";
import {
  getEffectiveNativeAuthSession,
  getMobileDashboardUrl,
  getNativeApiUrl,
} from "./native-session-values";

/** Shared items that go to the dashboard in the main web view. */
export type ForwardedSharePayloadDeps = WelcomeScreenDeps<
  "getInputs" | "getState" | "globalLogic" | "services" | "setState",
  "share"
>;

export const injectForwardedSharePayload = (
  deps: ForwardedSharePayloadDeps,
) => {
  const forwardedImageShare = deps.share.forwardedImageShare;
  if (forwardedImageShare && !isCurrentImageShare(deps, forwardedImageShare)) {
    if (
      deps.base
        .getState()
        .forwardedShareItems.some(
          (item) => item.kind === "image-placeholder",
        ) ||
      deps.share.lastInjectedShareNonce !==
        deps.base.getState().forwardedShareNonce
    ) {
      cancelSharedImage(deps, forwardedImageShare);
    } else {
      forwardSharedItems(deps, []);
    }
  }
  const webView = deps.base.getInputs().webViewRef.current;
  if (!deps.base.getState().isWebViewLoaded || !webView) {
    return;
  }
  const nonce = deps.base.getState().forwardedShareNonce;
  const items: MobileSharedPayloadItem[] = [
    ...deps.share.cancelledImageShareIds,
  ].map((id) => ({ kind: "image-cancelled", id }));
  if (nonce && deps.share.lastInjectedShareNonce !== nonce) {
    items.push(...deps.base.getState().forwardedShareItems);
  }
  const payload = buildMobileSharedPayload({ items, shareNonce: nonce });
  if (!payload) {
    return;
  }
  // Only a Memex page gets the shared items, never another site.
  webView.injectJavaScript(
    buildOriginGuardedScript(
      new URL(getMobileDashboardUrl(deps.base)).origin,
      deps.base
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
  deps: ForwardedSharePayloadDeps,
  state: Readonly<WelcomeScreenState>,
) {
  if (
    deps.share.forwardedImageShare &&
    !isCurrentImageShare(deps, deps.share.forwardedImageShare)
  ) {
    return null;
  }
  return buildMobileSharedPayload({
    items: state.forwardedShareItems,
    shareNonce: state.forwardedShareNonce,
  });
}
export const forwardSharedItems = (
  deps: ForwardedSharePayloadDeps,
  sharedItems: MobileSharedPayloadItem[],
  imageShare: ForwardedImageShare | null = null,
) => {
  deps.share.forwardedImageShare = imageShare;
  deps.base.setState({
    forwardedShareItems: sharedItems,
    forwardedShareNonce: createMobileSaveUrlRequestId(),
  });
};
export function getImageShareAccountId(
  deps: ForwardedSharePayloadDeps,
): string | null {
  const session = getEffectiveNativeAuthSession(deps.base);
  return session ? getJwtSubject(session.accessToken) : null;
}
export function isCurrentImageShare(
  deps: ForwardedSharePayloadDeps,
  share: ForwardedImageShare,
): boolean {
  return (
    !share.cancelled &&
    share.apiUrl === getNativeApiUrl(deps.base) &&
    share.accountGeneration === deps.share.shareAccountGeneration
  );
}
export function cancelSharedImage(
  deps: ForwardedSharePayloadDeps,
  share: ForwardedImageShare,
): void {
  if (share.cancelled) return;
  share.cancelled = true;
  deps.share.cancelledImageShareIds.add(share.id);
  if (deps.share.forwardedImageShare === share) {
    forwardSharedItems(deps, []);
  }
}
