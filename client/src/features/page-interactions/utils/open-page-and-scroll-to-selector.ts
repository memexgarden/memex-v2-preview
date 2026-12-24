import { Effect } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import { getMemexUrl } from "@/features/core/utils/memex-url-utils";
import { getContentEntityUrl } from "@app/common/features/core/utils/content/content-entity-utils";
import type { ChatThread } from "@app/common/features/ai-chat/storage/types";
import { buildSharedReadPath } from "@app/common/features/core/utils/content/shared-link-url";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import type { OperationContext } from "./operation-context";
import { requireCurrentUserId } from "./require-current-user-id";

const NOTES_READY_ATTEMPTS = 20;
const NOTES_READY_DELAY_MS = 200;

const tryAsync = <A>(run: (signal: AbortSignal) => Promise<A>) =>
  Effect.tryPromise({ try: run, catch: (error) => error });

/**
 * Opens the page of a highlight and scrolls to it. The page that asks can
 * close before that, so only a stop of the background ends the work. The
 * caller reports a failure.
 */
export function openPageAndScrollToSelector(
  ctx: OperationContext,
  {
    contentId,
    selectorId,
  }: {
    contentId: string;
    selectorId: string;
    threadId?: ChatThread["id"];
  },
): Promise<void> {
  return runBoundaryEffect(
    Effect.gen(function* () {
      const contentEntity = yield* findContentEntity(ctx, contentId);
      const url = yield* Effect.try({
        try: () =>
          contentEntity.type === "pdf"
            ? getMemexUrl(
                `${buildSharedReadPath({ contentId: contentEntity.id })}?selectorId=${encodeURIComponent(selectorId)}`,
              )
            : getContentEntityUrl(
                contentEntity,
                ctx.deps.services.runtimeConfig,
              ),
        catch: (error) => error,
      });
      if (!url) {
        return yield* Effect.fail(
          new Error(`Could not determine URL for contentId: ${contentId}`),
        );
      }

      const { id: tabId } = yield* tryAsync(() =>
        ctx.deps.browser.createTab(url),
      );
      if (!tabId) {
        return yield* Effect.fail(new Error("Failed to create new tab"));
      }
      if (contentEntity.type === "pdf") return;

      yield* waitForNotes(ctx, { tabId, contentId: contentEntity.id });
      yield* tryAsync((signal) =>
        ctx.deps
          .contentScriptRpcClient({ tabId, signal })
          .ui.anchorAndScrollToSelector({ contentId: selectorId }),
      );
    }),
    { signal: ctx.getRunSignal() },
  );
}

function findContentEntity(
  ctx: OperationContext,
  contentId: string,
): Effect.Effect<ContentEntity, unknown> {
  const storage = ctx.deps.storage.pageInteractions;
  return Effect.gen(function* () {
    const userId = yield* tryAsync(() => requireCurrentUserId(ctx.deps));
    const contentEntity =
      (yield* tryAsync(() =>
        storage.getContentEntityByUserLibraryId(contentId, userId),
      )) ??
      (yield* tryAsync(() =>
        storage.getContentEntitiesByIds([contentId], { user_id: userId }),
      ))[0] ??
      (yield* tryAsync(() =>
        storage.findPageEntityByExternalId(contentId, { user_id: userId }),
      ));
    if (!contentEntity) {
      return yield* Effect.fail(
        new Error(`Content entity not found for contentId: ${contentId}`),
      );
    }
    return contentEntity;
  });
}

function waitForNotes(
  ctx: OperationContext,
  { tabId, contentId }: { tabId: number; contentId: string },
): Effect.Effect<void, unknown> {
  return Effect.gen(function* () {
    for (let attempt = 0; attempt < NOTES_READY_ATTEMPTS; attempt++) {
      const loadState = yield* tryAsync(
        (signal) =>
          ctx.deps
            .contentScriptRpcClient({ tabId, signal })
            .notes.getNotesLoadState({ contentId }),
        // The content script might not be loaded yet.
      ).pipe(Effect.catch(() => Effect.succeed(undefined)));
      if (loadState === "success") return;
      yield* Effect.sleep(NOTES_READY_DELAY_MS);
    }
    return yield* Effect.fail(
      new Error(
        `Content script or notes not ready in tab ${tabId} after retries`,
      ),
    );
  });
}
