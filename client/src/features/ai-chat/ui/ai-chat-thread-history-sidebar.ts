import type { AIChatOperationContext } from "./ai-chat-operation-context";
import { getCurrentPageThreadHistoryContentId } from "./ai-chat-references";

export type AIChatThreadHistorySidebarContext = Pick<
  AIChatOperationContext,
  "setState"
>;

export function fetchAllThreads(
  ctx: Pick<
    AIChatOperationContext,
    "deps" | "getInputs" | "plugins" | "setState"
  >,
) {
  if (ctx.getInputs().readOnly) {
    return;
  }
  ctx.setState({ deleteThreadError: null });
  ctx.plugins.threadHistory.reload({
    currentPageContentId:
      ctx.getInputs().displayContext === "sidebar"
        ? getCurrentPageThreadHistoryContentId(ctx)
        : undefined,
  });
}

export function showThreadHistory(
  ctx: Pick<
    AIChatOperationContext,
    "deps" | "getInputs" | "plugins" | "setState"
  >,
) {
  if (ctx.getInputs().readOnly) {
    return;
  }
  ctx.setState({
    showThreadHistory: true,
    isThreadHistorySidebarOpen: true,
  });
  fetchAllThreads(ctx);
}

export function previewThreadHistorySidebarOverlay(
  ctx: Pick<
    AIChatOperationContext,
    "deps" | "getInputs" | "getState" | "plugins" | "setState"
  >,
) {
  if (
    ctx.getInputs().readOnly ||
    (ctx.getState().showThreadHistory &&
      ctx.getState().isThreadHistorySidebarOpen &&
      ctx.getState().threadHistorySidebarMode === "overlay")
  ) {
    return;
  }

  ctx.setState({
    showThreadHistory: true,
    isThreadHistorySidebarOpen: true,
    threadHistorySidebarMode: "overlay",
  });
  fetchAllThreads(ctx);
}

export function lockThreadHistorySidebar(
  ctx: Pick<
    AIChatOperationContext,
    "deps" | "getInputs" | "plugins" | "setState"
  >,
) {
  if (ctx.getInputs().readOnly) {
    return;
  }

  ctx.setState({
    showThreadHistory: true,
    isThreadHistorySidebarOpen: true,
    threadHistorySidebarMode: "locked",
  });
  fetchAllThreads(ctx);
}

export function closeThreadHistorySidebarOverlayPreview(
  ctx: Pick<AIChatOperationContext, "getState" | "setState">,
) {
  if (
    ctx.getState().threadHistorySidebarMode !== "overlay" ||
    !ctx.getState().isThreadHistorySidebarOpen
  ) {
    return;
  }

  ctx.setState({
    showThreadHistory: false,
    isThreadHistorySidebarOpen: false,
  });
}

export function hideThreadHistorySidebar(
  ctx: AIChatThreadHistorySidebarContext,
) {
  ctx.setState({
    showThreadHistory: false,
    isThreadHistorySidebarOpen: false,
  });
}

export function toggleThreadHistorySidebar(
  ctx: Pick<
    AIChatOperationContext,
    "deps" | "getInputs" | "getState" | "plugins" | "setState"
  >,
) {
  if (ctx.getInputs().readOnly) {
    return;
  }

  const nextIsOpen = !ctx.getState().isThreadHistorySidebarOpen;
  ctx.setState({
    showThreadHistory: nextIsOpen,
    isThreadHistorySidebarOpen: nextIsOpen,
  });

  if (nextIsOpen) {
    fetchAllThreads(ctx);
  }
}

export function toggleThreadHistorySidebarMode(
  ctx: Pick<AIChatOperationContext, "getState" | "setState">,
) {
  ctx.setState({
    threadHistorySidebarMode:
      ctx.getState().threadHistorySidebarMode === "overlay"
        ? "locked"
        : "overlay",
  });
}

export function setThreadHistorySidebarAvailableWidth(
  ctx: Pick<AIChatOperationContext, "getState" | "setState">,
  width: number,
) {
  const normalizedWidth = Math.max(0, Math.round(width));
  if (ctx.getState().threadHistorySidebarAvailableWidth === normalizedWidth) {
    return;
  }

  ctx.setState({
    threadHistorySidebarAvailableWidth: normalizedWidth,
  });
}

export function hideThreadHistory(ctx: AIChatThreadHistorySidebarContext) {
  ctx.setState({
    showThreadHistory: false,
    isThreadHistorySidebarOpen: false,
  });
}

export function openThreadHistoryMenu(
  ctx: AIChatThreadHistorySidebarContext,
  threadId: string,
  target: HTMLElement,
): void {
  ctx.setState({ threadHistoryMenu: { threadId, target } });
}

export function closeThreadHistoryMenu(
  ctx: AIChatThreadHistorySidebarContext,
): void {
  ctx.setState({ threadHistoryMenu: null });
}
