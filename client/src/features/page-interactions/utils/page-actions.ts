import { Effect } from "effect";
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

export async function openHelpPage(ctx: OperationContext) {
  ctx.deps.browser.openExtensionPage("options.html#help");
}

export function openPageWithSidebar(
  ctx: OperationContext,
  params: { url: string },
): Promise<void> {
  return Effect.runPromise(openPageWithSidebarEffect(ctx.deps, params));
}

export function getCurrentWindowTabImportPreview(ctx: OperationContext) {
  return Effect.runPromise(
    ctx.deps.services.pageInteractions.getCurrentWindowTabImportPreview(
      ctx.getCallingTabId(),
    ),
  );
}
