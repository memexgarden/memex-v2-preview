import { isMemexGetStartedPage } from "@/features/core/utils/memex-url-utils";
import { getHighlightTooltipSetting } from "../../utils/highlight-tooltip-settings";
import { resolveCurrentContentEntity } from "./contracts";
import type { HighlightingTooltipCore } from "./tooltip-core";

type ResetTooltip = { resetTooltipState(): void };

/** Whether the tooltip must stay closed on the current page. */
export function isTooltipBlockedForCurrentPage(
  ctx: Pick<HighlightingTooltipCore, "deps" | "getState">,
): boolean {
  const state = ctx.getState();
  if (!state.isAutoHighlightActive && state.isDisabledForSession) {
    return true;
  }

  if (ctx.deps.globalLogic.state.pageReadyForStorageOps !== true) {
    return true;
  }

  const highlightTooltipSetting = getHighlightTooltipSetting(
    ctx.deps.globalLogic.plugins.settings.state.settings,
  );

  if (
    !state.isAutoHighlightActive &&
    !highlightTooltipSetting?.config?.enabled
  ) {
    return true;
  }

  const blocklist = highlightTooltipSetting?.config?.blocklist ?? [];
  const currentContentEntity = resolveCurrentContentEntity(
    ctx.deps.globalLogic.state,
  );
  const currentUrl = currentContentEntity?.url ?? window.location.href;

  if (isMemexGetStartedPage(currentUrl)) {
    return true;
  }

  return blocklist.some((blocklistItem) => currentUrl.includes(blocklistItem));
}

/** Turns the highlight tooltip setting on or off. */
export async function toggleHighlightTooltipSetting(
  ctx: Pick<HighlightingTooltipCore, "deps" | "getSignal" | "getInputs"> &
    ResetTooltip,
): Promise<void> {
  const signal = ctx.getSignal();
  const { settings } = ctx.deps.globalLogic.plugins;
  const nextEnabled = !(
    getHighlightTooltipSetting(settings.state.settings)?.config?.enabled ??
    false
  );

  await settings.updateSettingConfig("highlightTooltip", {
    enabled: nextEnabled,
  });
  if (signal.aborted) {
    return;
  }
  if (!nextEnabled) {
    ctx.resetTooltipState();
  }

  ctx.getInputs().events.emitDetached({
    type: "showSaveNotification",
    notificationType: "highlightTooltip",
    status: nextEnabled ? "enabled" : "disabled",
  });
}

/** Turns the highlight tooltip setting on and opens the tooltip again. */
export async function turnOnHighlightTooltip(
  ctx: Pick<
    HighlightingTooltipCore,
    "deps" | "setState" | "getSignal" | "getInputs" | "executeTask"
  >,
): Promise<void> {
  const enableTooltip = (async () => {
    const signal = ctx.getSignal();
    await ctx.deps.globalLogic.plugins.settings.updateSettingConfig(
      "highlightTooltip",
      { enabled: true },
    );
    if (signal.aborted) {
      return;
    }
    ctx.getInputs().events.emitDetached({
      type: "showSaveNotification",
      notificationType: "highlightTooltip",
      status: "enabled",
    });

    ctx.setState({
      isDisabledForSession: false,
      isMoreMenuOpen: false,
    });
  })();
  await ctx.executeTask("enableTooltip", async () => {
    await enableTooltip;
  });
  await enableTooltip;
}

/** Adds the current page to the blocklist of the highlight tooltip. */
export async function addCurrentPageToTooltipBlocklist(
  ctx: Pick<
    HighlightingTooltipCore,
    "deps" | "getConnectionSignal" | "executeTask" | "getOwnerWindow"
  > &
    ResetTooltip,
): Promise<void> {
  const blockTooltip = (async () => {
    const signal = ctx.getConnectionSignal();
    const { settings } = ctx.deps.globalLogic.plugins;
    const setting = getHighlightTooltipSetting(settings.state.settings);
    const currentContentEntity = resolveCurrentContentEntity(
      ctx.deps.globalLogic.state,
    );
    const currentUrl =
      currentContentEntity?.url ??
      ctx.getOwnerWindow().location.href.split("#")[0];
    const blocklist = setting?.config?.blocklist ?? [];

    await settings.updateSettingConfig("highlightTooltip", {
      blocklist: blocklist.includes(currentUrl)
        ? blocklist
        : [...blocklist, currentUrl],
    });

    if (!signal.aborted) {
      ctx.resetTooltipState();
    }
  })();
  await ctx.executeTask("blockTooltip", async () => {
    await blockTooltip;
  });
  await blockTooltip;
}
