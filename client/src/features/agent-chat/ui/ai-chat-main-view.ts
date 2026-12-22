import { observeResize } from "@/features/core/logic/observe-resize";
import type { AIChatOperationContext } from "./ai-chat-operation-context";
import { setThreadHistorySidebarAvailableWidth } from "./ai-chat-thread-history-sidebar";

export type AIChatMainViewContext = Pick<
  AIChatOperationContext,
  "fields" | "getState" | "setState"
>;

export function setChatSurfaceElement(
  ctx: AIChatMainViewContext,
  element: HTMLDivElement | null,
): void {
  if (ctx.fields.chatSurfaceElement === element) return;
  ctx.fields.unobserveChatSurfaceResize?.();
  ctx.fields.unobserveChatSurfaceResize = undefined;
  ctx.fields.chatSurfaceElement = element;
  if (!element) return;
  const updateWidth = () =>
    setThreadHistorySidebarAvailableWidth(
      ctx,
      element.getBoundingClientRect().width,
    );
  updateWidth();
  ctx.fields.unobserveChatSurfaceResize = observeResize(element, updateWidth);
}

// The thread composer floats over the timeline, as in T3 Code. Its height
// becomes space at the end of the list, so the last message scrolls above it.
export function setThreadComposerOverlayElement(
  ctx: AIChatMainViewContext,
  element: HTMLDivElement | null,
): void {
  if (ctx.fields.threadComposerOverlayElement === element) return;
  ctx.fields.unobserveThreadComposerOverlayResize?.();
  ctx.fields.unobserveThreadComposerOverlayResize = undefined;
  ctx.fields.threadComposerOverlayElement = element;
  if (!element) return;
  const updateHeight = () => {
    const height = Math.ceil(element.getBoundingClientRect().height);
    if (height <= 0 || height === ctx.getState().threadComposerOverlayHeight)
      return;
    ctx.setState({ threadComposerOverlayHeight: height });
  };
  updateHeight();
  ctx.fields.unobserveThreadComposerOverlayResize = observeResize(
    element,
    updateHeight,
  );
}

export function setMessageListElement(
  ctx: Pick<AIChatOperationContext, "fields">,
  element: HTMLDivElement | null,
): void {
  ctx.fields.messageListElement = element;
}

export function handleMessageListScroll(
  ctx: Pick<AIChatOperationContext, "getInputs">,
  event: {
    target: EventTarget | null;
    currentTarget: HTMLDivElement;
  },
): void {
  if (event.target !== event.currentTarget) return;
  ctx
    .getInputs()
    .onMainContentScrolledChange?.(event.currentTarget.scrollTop > 0);
}

export function markInitialComposerEditorReady(
  ctx: Pick<
    AIChatOperationContext,
    "getEditorCacheId" | "getState" | "setState"
  >,
  editorId: string,
): void {
  const readyKey = `${ctx.getState().threadId ?? "new-thread"}:${editorId}`;
  if (ctx.getState().readyInitialComposerEditorIds.includes(readyKey)) return;
  const readyEditorIds = [
    ...ctx.getState().readyInitialComposerEditorIds,
    readyKey,
  ];
  if (
    ctx.getState().threadId != null &&
    ctx.getState().threadLoadState === "success" &&
    ctx.getState().messages.some((message) => message.llmMessage != null) &&
    ctx.getState().messages.every((message) => {
      const messageEditorId =
        message.llmMessage?.role === "assistant"
          ? `ai-chat-${message.id}`
          : ctx.getEditorCacheId(message.id.toString());
      return readyEditorIds.includes(
        `${ctx.getState().threadId}:${messageEditorId}`,
      );
    })
  ) {
    readyEditorIds.push(`${ctx.getState().threadId}:initial-thread`);
  }
  ctx.setState({
    readyInitialComposerEditorIds: readyEditorIds,
  });
}

export function isInitialComposerEditorReady(
  ctx: Pick<AIChatOperationContext, "getState">,
  editorId: string,
  state = ctx.getState(),
): boolean {
  return state.readyInitialComposerEditorIds.includes(
    `${state.threadId ?? "new-thread"}:${editorId}`,
  );
}

export function shouldAnimateVanillaChatEntry(
  ctx: Pick<AIChatOperationContext, "fields">,
  params: {
    isVanillaChatThread: boolean;
    isSurfaceActive: boolean;
    isReadOnly: boolean;
  },
): boolean {
  const shouldAnimate =
    params.isVanillaChatThread &&
    params.isSurfaceActive &&
    !params.isReadOnly &&
    !ctx.fields.hasAnimatedVanillaChatEntry;
  if (!params.isSurfaceActive) ctx.fields.hasAnimatedVanillaChatEntry = false;
  if (shouldAnimate) ctx.fields.hasAnimatedVanillaChatEntry = true;
  return shouldAnimate;
}

export function syncMainViewAfterRender(
  ctx: Pick<
    AIChatOperationContext,
    "fields" | "getSignal" | "getState" | "setState"
  >,
): void {
  if (ctx.getSignal().aborted) return;
  ctx.fields.messageListElement?.style.setProperty(
    "--memex-ai-chat-message-list-height",
    `${ctx.fields.messageListElement.clientHeight}px`,
  );
  const { messages, isStreaming, targetMessageId, threadLoadState } =
    ctx.getState();
  const latestSentUserMessageId =
    messages.toReversed().find((message) => message.llmMessage?.role === "user")
      ?.id ?? null;
  if (
    latestSentUserMessageId != null &&
    latestSentUserMessageId !== ctx.fields.previousLatestSentUserMessageId &&
    isStreaming &&
    ctx.fields.messageListElement
  ) {
    const message = ctx.fields.messageListElement.querySelector(
      `#message-${latestSentUserMessageId}`,
    ) as HTMLElement | null;
    if (message) {
      const listRect = ctx.fields.messageListElement.getBoundingClientRect();
      const messageRect = message.getBoundingClientRect();
      const paddingTop =
        Number.parseFloat(
          window.getComputedStyle(ctx.fields.messageListElement).paddingTop,
        ) || 0;
      ctx.fields.messageListElement.scrollTo({
        top: Math.max(
          0,
          ctx.fields.messageListElement.scrollTop +
            messageRect.top -
            listRect.top -
            paddingTop,
        ),
        behavior: "smooth",
      });
      ctx.fields.previousLatestSentUserMessageId = latestSentUserMessageId;
    }
  }
  if (!isStreaming) {
    ctx.fields.previousLatestSentUserMessageId = latestSentUserMessageId;
  }
  if (targetMessageId == null) {
    ctx.fields.lastHighlightedMessageId = null;
  }
  if (
    targetMessageId != null &&
    targetMessageId !== ctx.fields.lastHighlightedMessageId &&
    threadLoadState === "success" &&
    ctx.fields.messageListElement
  ) {
    const message = ctx.fields.messageListElement.querySelector(
      `#message-${targetMessageId}`,
    );
    if (message) {
      ctx.fields.lastHighlightedMessageId = targetMessageId;
      ctx.setState({ highlightedMessageId: targetMessageId });
      if (ctx.fields.highlightedMessageTimer)
        clearTimeout(ctx.fields.highlightedMessageTimer);
      ctx.fields.highlightedMessageTimer = setTimeout(() => {
        if (ctx.getState().highlightedMessageId === targetMessageId) {
          ctx.setState({ highlightedMessageId: null });
        }
      }, 2400);
    }
  }
}
