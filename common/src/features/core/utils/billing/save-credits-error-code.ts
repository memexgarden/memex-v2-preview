import { SAVE_INSUFFICIENT_CREDITS_ERROR_CODE } from "@app/common/features/entitlements/types";

/**
 * A save that needs credits the user does not have: on a self-hosted server
 * also one whose memex.garden account is missing or used up.
 */
export const isSaveCreditsErrorCode = (code: unknown): boolean =>
  code === SAVE_INSUFFICIENT_CREDITS_ERROR_CODE ||
  code === "MEMEX_SERVICES_NOT_CONNECTED" ||
  code === "MEMEX_SERVICES_INSUFFICIENT_CREDITS";
