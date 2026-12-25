import {
  buildXLinkAuthRelayUrl,
  X_LINK_ACCOUNT_QUERY_PARAM,
  X_LINK_START_QUERY_PARAM,
} from "@/features/auth/types";

/**
 * The X link that the settings page asked this window for. The relay page
 * gives the settings page the session of this window.
 */
export function readXLinkRequest(search: string, userId: string) {
  const params = new URLSearchParams(search);
  const requestId = params.get(X_LINK_START_QUERY_PARAM);
  if (!requestId) return null;
  // An older extension does not name its account.
  const accountId = params.get(X_LINK_ACCOUNT_QUERY_PARAM);
  return {
    isForOtherAccount: accountId !== null && accountId !== userId,
    relayUrl: buildXLinkAuthRelayUrl(
      new URL("/dashboard", window.location.origin).href,
      requestId,
    ),
  };
}
