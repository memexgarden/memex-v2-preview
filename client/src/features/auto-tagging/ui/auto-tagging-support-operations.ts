import type { ExtUIContextType } from "@/features/core/live/ui/types";
import type { AutoTaggingManagerDependencies } from "./auto-tagging-manager-state";

type BgModules = ExtUIContextType["bgModules"];

/**
 * Opens the support chat for the user's click. A failure is an answer to that
 * click, so it is reported also when the manager closed in the meantime.
 */
export async function openAutoTaggingSupportChat(
  deps: {
    bgModules: Pick<BgModules, "errorHandling"> & {
      auth: Pick<BgModules["auth"], "getCurrentUser">;
    };
  },
  params: {
    anchor: Element;
    supportChat: AutoTaggingManagerDependencies["uiCapabilities"]["supportChat"];
  },
): Promise<void> {
  try {
    await params.supportChat.openSupportChat({
      getCurrentUser: () => deps.bgModules.auth.getCurrentUser(),
      anchor: params.anchor,
    });
  } catch (error) {
    deps.bgModules.errorHandling.events.emitDetached({
      type: "captureError",
      error,
      options: {
        context: "Failed to open auto-tagging support chat",
        errorClass: "yellow",
      },
    });
    throw error;
  }
}
