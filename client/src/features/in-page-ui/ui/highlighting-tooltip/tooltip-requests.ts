import { isOnboardingMemexWikipediaUrl } from "@app/common/features/core/utils/onboarding/onboarding-tutorial-urls";
import { DEFAULT_AGENT_CHAT_EDITOR_ID } from "@/features/core/ui/components/shared-composer/types";
import type { OnboardingSubstepId } from "@app/common/features/onboarding/types";
import { resolveCurrentContentEntity } from "./contracts";
import type { AskAISource, HighlightingTooltipCore } from "./tooltip-core";

type RequestContext = Pick<HighlightingTooltipCore, "deps" | "getInputs">;

function completeOnboardingSubstepOnWikipedia(
  ctx: RequestContext,
  substepId: OnboardingSubstepId,
): void {
  const currentContentEntity = resolveCurrentContentEntity(
    ctx.deps.globalLogic.state,
  );
  const onboardingUrl =
    ctx.deps.globalLogic.plugins.onboarding.state.currentUrl ??
    currentContentEntity?.url ??
    (typeof window !== "undefined" ? window.location.href : "");

  if (!isOnboardingMemexWikipediaUrl(onboardingUrl)) {
    return;
  }

  ctx.getInputs().events.emitDetached({
    type: "onboarding_completeSubsteps",
    substepIds: [substepId],
  });
}

/** Completes the onboarding step for a web highlight on the onboarding page. */
export function maybeCompleteOnboardingWebHighlight(ctx: RequestContext): void {
  completeOnboardingSubstepOnWikipedia(ctx, "annotation-web-highlight");
}

/** Completes the onboarding step for Ask AI from the tooltip on the onboarding page. */
export function maybeCompleteOnboardingWebAskAIFromTooltip(
  ctx: RequestContext,
  source: AskAISource | undefined,
): void {
  if (source !== "highlight-tooltip") {
    return;
  }

  completeOnboardingSubstepOnWikipedia(ctx, "ask-ai-about-sections-web");
}

function isAiEditorId(editorId?: string | null): editorId is string {
  return editorId?.startsWith("agent-chat-") ?? false;
}

/** The active AI chat editor, or the default AI chat editor. */
export function getPreferredAiEditorId(
  ctx: Pick<HighlightingTooltipCore, "deps">,
): string {
  const activeEditorId = ctx.deps.globalLogic.state.activeEditorId;

  if (
    isAiEditorId(activeEditorId) &&
    ctx.deps.globalLogic.getEditor(activeEditorId)
  ) {
    return activeEditorId;
  }

  return DEFAULT_AGENT_CHAT_EDITOR_ID;
}

/** Asks the editors to add a reference to the selector. */
export function requestSelectorReferenceAdd(
  ctx: Pick<HighlightingTooltipCore, "getInputs">,
  params: {
    selectorId: string;
    routing: "new-note" | "last-active-editor";
  },
): void {
  ctx.getInputs().events.emitDetached({
    type: "selectorReferenceAddRequested",
    selectorId: params.selectorId,
    routing: params.routing,
  });
}

/** Opens the search in the sidebar, with the selected text as the query. */
export function openSidebarSearch(
  ctx: Pick<
    HighlightingTooltipCore,
    "getState" | "setState" | "getInputs" | "getOwnerWindow"
  >,
): void {
  const selection = ctx.getOwnerWindow().getSelection();
  const range =
    selection && selection.rangeCount > 0 && !selection.isCollapsed
      ? selection.getRangeAt(0)
      : ctx.getState().selectionRange;

  if (!range || range.collapsed) {
    ctx.getInputs().events.emitDetached({
      type: "sidebarOpen",
      tab: "search",
    });
    return;
  }

  const selectedText = range.toString().trim();
  if (selection) {
    selection.removeAllRanges();
  }
  ctx.setState({ isOpen: false });

  ctx.getInputs().events.emitDetached({
    type: "sidebarOpen",
    tab: "search",
    searchQuery: selectedText,
  });
}
