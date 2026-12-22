import {
  MOBILE_OAUTH_RESULT_EVENT_TYPE,
  type MobileOAuthBridgeResult,
} from "@app/common/features/auth/mobile-oauth-bridge";
import {
  MOBILE_SELECT_INSTANCE_RESULT_EVENT_TYPE,
  type MobileSelectInstanceBridgeResult,
} from "@app/common/features/self-hosting/mobile-instance-bridge";
import {
  MOBILE_UPGRADE_RESULT_EVENT_TYPE,
  type MobileUpgradeBridgeResult,
} from "@app/common/features/entitlements/mobile-upgrade-bridge";
import {
  MOBILE_RESTORE_PURCHASE_RESULT_EVENT_TYPE,
  type MobileRestorePurchaseBridgeResult,
} from "@app/common/features/entitlements/mobile-restore-purchase-bridge";
import {
  MOBILE_SHARE_RESULT_EVENT_TYPE,
  type MobileShareBridgeResult,
} from "@app/common/features/mobile-share/mobile-share-bridge";
import {
  MOBILE_CONTENT_SCRIPT_NATIVE_MESSAGE_EVENT,
  type MobileBrowserBridgeMessage,
  type MobileShellColorThemeSyncMessage,
} from "@app/common/features/mobile-browser/mobile-browser-bridge";
import type {
  MobileSidebarCommandMessage,
  MobileSidebarPageContextMessage,
  MobileSidebarPageHelperReadyMessage,
  MobileSidebarPanelMessage,
} from "@app/common/features/mobile-browser/page-bridge-protocol";

export const buildMobileOAuthResultDispatchScript = (
  result: MobileOAuthBridgeResult,
  trustedOrigin?: string,
): string => {
  const serializedResult = JSON.stringify(result)
    .replaceAll("\\", "\\\\")
    .replaceAll("'", "\\'");
  const serializedEventType = JSON.stringify(MOBILE_OAUTH_RESULT_EVENT_TYPE);

  return `(() => {
  try {
    ${trustedOrigin ? `if (location.origin !== ${JSON.stringify(trustedOrigin)}) return;` : ""}
    ${result.resumed ? 'if (!["/auth", "/auth/"].includes(location.pathname)) return;' : ""}
    const detail = JSON.parse('${serializedResult}');
    window.dispatchEvent(new CustomEvent(${serializedEventType}, { detail }));
  } catch {
  }
})();
true;`;
};

export const buildMobileSelectInstanceResultDispatchScript = (
  result: MobileSelectInstanceBridgeResult,
  trustedOrigin: string,
): string => {
  const serializedResult = JSON.stringify(result)
    .replaceAll("\\", "\\\\")
    .replaceAll("'", "\\'");
  const serializedEventType = JSON.stringify(
    MOBILE_SELECT_INSTANCE_RESULT_EVENT_TYPE,
  );

  return `(() => {
  try {
    if (location.origin !== ${JSON.stringify(trustedOrigin)}) return;
    const detail = JSON.parse('${serializedResult}');
    window.dispatchEvent(new CustomEvent(${serializedEventType}, { detail }));
  } catch {
  }
})();
true;`;
};

export const buildMobileUpgradeResultDispatchScript = (
  result: MobileUpgradeBridgeResult,
): string => {
  const serializedResult = JSON.stringify(result)
    .replaceAll("\\", "\\\\")
    .replaceAll("'", "\\'");
  const serializedEventType = JSON.stringify(MOBILE_UPGRADE_RESULT_EVENT_TYPE);

  return `(() => {
  try {
    const detail = JSON.parse('${serializedResult}');
    window.dispatchEvent(new CustomEvent(${serializedEventType}, { detail }));
  } catch {
  }
})();
true;`;
};

export const buildMobileRestorePurchaseResultDispatchScript = (
  result: MobileRestorePurchaseBridgeResult,
): string => {
  const serializedResult = JSON.stringify(result)
    .replaceAll("\\", "\\\\")
    .replaceAll("'", "\\'");
  const serializedEventType = JSON.stringify(
    MOBILE_RESTORE_PURCHASE_RESULT_EVENT_TYPE,
  );

  return `(() => {
  try {
    const detail = JSON.parse('${serializedResult}');
    window.dispatchEvent(new CustomEvent(${serializedEventType}, { detail }));
  } catch {
  }
})();
true;`;
};

export const buildMobileShareResultDispatchScript = (
  result: MobileShareBridgeResult,
): string => {
  const serializedDetail = JSON.stringify(result);
  const serializedEventType = JSON.stringify(MOBILE_SHARE_RESULT_EVENT_TYPE);

  return `(() => {
  try {
    const detail = ${serializedDetail};
    window.dispatchEvent(new CustomEvent(${serializedEventType}, { detail }));
  } catch {
  }
})();
true;`;
};

/** What the app dispatches into a web view on the native message event. */
export type MobileNativeDispatchMessage =
  | MobileBrowserBridgeMessage
  | MobileSidebarPageContextMessage
  | MobileSidebarCommandMessage
  | MobileSidebarPanelMessage
  | MobileSidebarPageHelperReadyMessage;

export const buildMobileNativeBridgeDispatchScript = (
  message: MobileNativeDispatchMessage,
): string => {
  const serializedMessage = JSON.stringify(message);
  const serializedEventName = JSON.stringify(
    MOBILE_CONTENT_SCRIPT_NATIVE_MESSAGE_EVENT,
  );

  return `(() => {
  try {
    window.dispatchEvent(new CustomEvent(${serializedEventName}, { detail: ${serializedMessage} }));
  } catch {
  }
})();
true;`;
};

export const buildMobileShellColorThemeSyncDispatchScript = (
  message: MobileShellColorThemeSyncMessage,
): string => buildMobileNativeBridgeDispatchScript(message);
