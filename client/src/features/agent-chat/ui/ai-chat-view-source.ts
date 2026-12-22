import type {
  AIChatModelSpeed,
  AIChatSelectedModel,
} from "@app/common/features/ai-chat/types";
import type { AIChatModelSource } from "@app/common/features/users/types";
import { isAskAIGlobalDebugOverrideEnabled } from "./debug";
import type {
  AIChatGlobalState,
  AIChatViewSourceSnapshot,
} from "./ai-chat-logic-types";
import {
  getHasExplicitChatModelSelectionFor,
  getSelectedChatModelIdFor,
  getSelectedModelSourceFor,
  getSelectedOpenRouterModelIdFor,
  getSendModelErrorFor,
  getUnavailableChatModelMessageFor,
} from "../utils/ai-chat-model-source";
import {
  getOpenRouterSelectedModelsFor,
  getSelectedModelPickerValueFor,
  getSelectedModelsFor,
  getSelectedSpeedFor,
} from "../utils/ai-chat-model-picker";
import type { AIChatOperationContext } from "./ai-chat-operation-context";

export type AIChatViewSourceContext = Pick<
  AIChatOperationContext,
  "deps" | "getState" | "getViewSource"
>;

export function isDebugAskAIEnabled(ctx: AIChatViewSourceContext): boolean {
  return (
    ctx.getState().debugAskAIEnabled || isAskAIGlobalDebugOverrideEnabled()
  );
}

export function getLiveGlobalState(
  ctx: AIChatViewSourceContext,
): AIChatGlobalState {
  return ctx.deps.globalLogic.state;
}

export function liveViewSource(
  ctx: AIChatViewSourceContext,
): AIChatViewSourceSnapshot {
  const globalState = getLiveGlobalState(ctx);
  return ctx.getViewSource({
    state: ctx.getState(),
    storedAiChatSettings:
      ctx.deps.globalLogic.plugins.settings.state.settings?.aiChat,
    userEntitlements: globalState.user?.entitlements,
  });
}

export function hasExplicitChatModelSelection(
  ctx: AIChatViewSourceContext,
): boolean {
  return getHasExplicitChatModelSelectionFor(liveViewSource(ctx));
}

export function unavailableChatModelMessage(
  ctx: AIChatViewSourceContext,
): string {
  return getUnavailableChatModelMessageFor(liveViewSource(ctx));
}

/**
 * The model a send uses. Throws when none is usable; an unusable provider
 * connection carries the authentication error code, so the reply offers
 * Reconnect.
 */
export function getSendableChatModelId(ctx: AIChatViewSourceContext): string {
  const src = liveViewSource(ctx);
  const sendError = getSendModelErrorFor(src);
  if (sendError) throw sendError;
  return getSelectedChatModelIdFor(src);
}

export function selectedModelSource(
  ctx: AIChatViewSourceContext,
): AIChatModelSource | null {
  return getSelectedModelSourceFor(liveViewSource(ctx));
}

function selectedOpenRouterModelId(
  ctx: AIChatViewSourceContext,
): string | null {
  return getSelectedOpenRouterModelIdFor(liveViewSource(ctx));
}

export function openRouterSelectedModels(
  ctx: AIChatViewSourceContext,
): AIChatSelectedModel[] {
  return getOpenRouterSelectedModelsFor(liveViewSource(ctx));
}

export function selectedSpeed(ctx: AIChatViewSourceContext): AIChatModelSpeed {
  const src = liveViewSource(ctx);
  const selectedValue = getSelectedModelPickerValueFor(src);
  const supportsFastMode =
    getSelectedModelsFor(src).find((model) => model.id === selectedValue)
      ?.supportsFastMode === true;
  return supportsFastMode ? getSelectedSpeedFor(src) : "standard";
}
