import type { OAuthProviderId } from "@app/common/features/auth/services/types";
export const MEMEX_OFFSCREEN_AUTH_START = "MEMEX_OFFSCREEN_AUTH_START";
export type OffscreenAuthStartMessage = {
  type: typeof MEMEX_OFFSCREEN_AUTH_START;
  /** The result names it, so that it answers only this request. */
  requestId: string;
  provider: OAuthProviderId;
  scopes?: string;
};
export type OffscreenAuthStartResponse =
  | {
      ok: true;
    }
  | {
      ok: false;
      error: string;
    };
