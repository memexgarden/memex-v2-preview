import { DEFAULT_AI_CHAT_SELECTED_MODEL_IDS } from "@app/common/features/ai-chat/types";

/** The Postgres function that returns the signed-in user's boot data in one read. */
export const CURRENT_USER_BOOT_BUNDLE_RPC =
  "memex_get_current_user_boot_bundle";

/**
 * The arguments of the boot bundle call. The boot script and Storage both send
 * these, so the boot request and the app's request stay byte-identical.
 */
export function buildCurrentUserBootBundleRpcArgs(): {
  p_default_openrouter_model_ids: string[];
} {
  return {
    p_default_openrouter_model_ids: [...DEFAULT_AI_CHAT_SELECTED_MODEL_IDS],
  };
}
