import {
  MOBILE_SIDEBAR_COMMAND_MESSAGE_TYPE,
  MOBILE_SIDEBAR_PAGE_CONTEXT_MESSAGE_TYPE,
  MOBILE_SIDEBAR_PAGE_HELPER_READY_MESSAGE_TYPE,
  MOBILE_SIDEBAR_PANEL_MESSAGE_TYPE,
  type MobileSidebarPageContext,
} from "@/features/mobile-browser/page-bridge/protocol";
import type { MobileSidebarDrawerAction } from "@/features/mobile-browser/types";
import { isMobileSidebarDrawerAction } from "@/features/mobile-browser/ui/mobile-browser-messages";

/** A sidebar action that the person tapped on the page or in the app. */
export interface SidebarCommand {
  action: MobileSidebarDrawerAction;
  selectorId: string | undefined;
  triggerViewportY: number | undefined;
}

export type NativeMessage =
  | { kind: "pageContext"; context: MobileSidebarPageContext }
  | { kind: "pageHelperReady"; documentKey: string }
  | ({ kind: "command" } & SidebarCommand)
  | { kind: "panelClosed" };

export function isPlainObject(
  value: unknown,
): value is Record<string, unknown> {
  return value != null && typeof value === "object" && !Array.isArray(value);
}

function readPageContext(value: unknown): MobileSidebarPageContext | null {
  if (
    !isPlainObject(value) ||
    typeof value.documentKey !== "string" ||
    (value.url !== null && typeof value.url !== "string") ||
    (value.title !== null && typeof value.title !== "string")
  ) {
    return null;
  }
  return value as unknown as MobileSidebarPageContext;
}

/** A checked message of the app, or null for anything else. */
export function readNativeMessage(message: unknown): NativeMessage | null {
  if (!isPlainObject(message)) {
    return null;
  }
  if (message.type === MOBILE_SIDEBAR_PAGE_CONTEXT_MESSAGE_TYPE) {
    const context = readPageContext(message.context);
    return context ? { kind: "pageContext", context } : null;
  }
  if (message.type === MOBILE_SIDEBAR_PAGE_HELPER_READY_MESSAGE_TYPE) {
    return typeof message.documentKey === "string"
      ? { kind: "pageHelperReady", documentKey: message.documentKey }
      : null;
  }
  if (message.type === MOBILE_SIDEBAR_COMMAND_MESSAGE_TYPE) {
    return isMobileSidebarDrawerAction(message.action)
      ? {
          kind: "command",
          action: message.action,
          selectorId:
            typeof message.selectorId === "string"
              ? message.selectorId
              : undefined,
          triggerViewportY:
            typeof message.triggerViewportY === "number"
              ? message.triggerViewportY
              : undefined,
        }
      : null;
  }
  return message.type === MOBILE_SIDEBAR_PANEL_MESSAGE_TYPE &&
    message.request === "close"
    ? { kind: "panelClosed" }
    : null;
}
