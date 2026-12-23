import { getMemexUrl } from "@/features/core/utils/memex-url-utils";
import { getContentEntityUrl } from "@app/common/features/core/utils/content/content-entity-utils";
import { sleep } from "@/features/core/utils/sleep";
import type { ChatThread } from "@app/common/features/ai-chat/storage/types";
import { buildSharedReadPath } from "@app/common/features/core/utils/content/shared-link-url";
import type { OperationContext } from "./operation-context";

export async function openPageAndScrollToSelector(
  ctx: OperationContext,
  {
    contentId,
    selectorId,
  }: {
    contentId: string;
    selectorId: string;
    threadId?: ChatThread["id"];
  },
) {
  const userId = (await ctx.deps.services.auth.getCurrentUser())?.uid;
  if (!userId) {
    throw new Error("User ID is required");
  }

  const byLibraryId =
    await ctx.deps.storage.pageInteractions.getContentEntityByUserLibraryId(
      contentId,
      userId,
    );
  const byContentId = byLibraryId
    ? null
    : (
        await ctx.deps.storage.pageInteractions.getContentEntitiesByIds(
          [contentId],
          { user_id: userId },
        )
      )[0];
  const byExternalId =
    byLibraryId || byContentId
      ? null
      : await ctx.deps.storage.pageInteractions.findPageEntityByExternalId(
          contentId,
          { user_id: userId },
        );
  const contentEntity = byLibraryId ?? byContentId ?? byExternalId;

  if (!contentEntity) {
    throw new Error(`Content entity not found for contentId: ${contentId}`);
  }

  const url =
    contentEntity.type === "pdf"
      ? getMemexUrl(
          `${buildSharedReadPath({ contentId: contentEntity.id })}?selectorId=${encodeURIComponent(selectorId)}`,
        )
      : getContentEntityUrl(contentEntity, ctx.deps.services.runtimeConfig);

  if (!url) {
    throw new Error(`Could not determine URL for contentId: ${contentId}`);
  }

  const tab = await ctx.deps.browser.createTab(url);
  if (!tab.id) {
    throw new Error("Failed to create new tab");
  }

  if (contentEntity.type === "pdf") {
    return;
  }

  let isReady = false;
  const contentIdForNotes = contentEntity.id;
  for (let i = 0; i < 20; i++) {
    try {
      const loadState = await ctx.deps
        .contentScriptRpcClient({ tabId: tab.id })
        .notes.getNotesLoadState({ contentId: contentIdForNotes });
      if (loadState === "success") {
        isReady = true;
        break;
      }
    } catch (e) {
      // Content script might not be loaded yet
    }
    await sleep(200);
  }

  // if (selector) {
  //     await ctx.deps
  //         .contentScriptRpcClient({ tabId: tab.id })
  //         .notes.loadThreadMessageSelectors({ threadId })
  // }

  if (isReady) {
    await ctx.deps
      .contentScriptRpcClient({ tabId: tab.id })
      .ui.anchorAndScrollToSelector({ contentId: selectorId });
  } else {
    const error = new Error(
      `Content script or notes not ready in tab ${tab.id} after retries`,
    );
    ctx.deps.services.errorHandling.captureError(error, {
      context: "page-interactions:open-page-and-scroll-to-selector",
      errorClass: "yellow",
    });
    throw error;
  }
}
