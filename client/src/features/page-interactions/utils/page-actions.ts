import { Effect } from "effect";
import type { PageInteractionsBackgroundRemoteInterface } from "../logic/types";
import { getPersonalPageStatusEffect } from "./get-personal-page-status";
import { openPageWithSidebarEffect } from "./open-page-with-sidebar";
import type { OperationContext } from "./operation-context";

export async function setBadgeText(
  ctx: OperationContext,
  text: string,
  context?: { tabId?: number },
) {
  await ctx.deps.browser.setBadgeText({
    text,
    tabId: context?.tabId,
  });
}

export async function getHtmlFromTab(ctx: OperationContext, _tabId?: number) {
  const tabId = _tabId ?? (await ctx.deps.browser.getActiveTab())?.id;
  if (!tabId) {
    throw new Error("Could not determine current active tab ID");
  }
  const pageContent =
    await ctx.deps.services.pageInteractions.extractPageContentFromTabId(tabId);
  return pageContent.cleanedHtml;
}

export async function scrollToSelector(
  ctx: OperationContext,
  contentId: string,
  context?: { tabId?: number },
) {
  return ctx.deps.services.pageInteractions.scrollToSelector(
    contentId,
    context?.tabId,
  );
}

export async function openHelpPage(ctx: OperationContext) {
  ctx.deps.browser.openExtensionPage("options.html#help");
}

export function openPageWithSidebar(
  ctx: OperationContext,
  params: { url: string },
): Promise<void> {
  return Effect.runPromise(openPageWithSidebarEffect(ctx.deps, params));
}

export function getPersonalPageStatus(
  ctx: OperationContext,
  params: {
    externalId: string;
    normalizedUrl: string;
  },
): ReturnType<
  PageInteractionsBackgroundRemoteInterface["getPersonalPageStatus"]
> {
  return Effect.runPromise(getPersonalPageStatusEffect(ctx.deps, params));
}

export function getCurrentWindowTabImportPreview(ctx: OperationContext) {
  return ctx.deps.services.pageInteractions.getCurrentWindowTabImportPreview(
    ctx.getCallingTabId(),
  );
}
