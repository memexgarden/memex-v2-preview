import { toastManager } from "@/features/core/ui/coss/toast";
import type { ExtUIContextType } from "@/features/core/live/ui/types";

/**
 * Opens or closes the support chat at `anchor`. A failure is reported and
 * thrown, and a toast shows it while `getSignal()` is not aborted.
 */
export async function toggleDashboardHelpChat(params: {
  bgModules: Pick<ExtUIContextType["bgModules"], "auth" | "errorHandling">;
  uiCapabilities: Pick<ExtUIContextType["uiCapabilities"], "supportChat">;
  getSignal: () => AbortSignal;
  anchor: Element;
  fallbackToHelpDesk: boolean;
}): Promise<void> {
  const { bgModules } = params;
  try {
    await params.uiCapabilities.supportChat.toggleSupportChat({
      getCurrentUser: () => bgModules.auth.getCurrentUser(),
      fallbackToHelpDesk: params.fallbackToHelpDesk,
      anchor: params.anchor,
    });
  } catch (error) {
    // oxlint-disable-next-line architecture/logic-signal -- Rule W: the failure of the user's help chat request is reported also after the action bar closes; the toast below checks the signal.
    bgModules.errorHandling.events.emitDetached({
      type: "captureError",
      error,
      options: {
        context: "Failed to open help chat",
        errorClass: "yellow",
      },
    });
    if (!params.getSignal().aborted) {
      toastManager.add({
        type: "error",
        title: "Could not open support chat",
      });
    }
    throw error;
  }
}
