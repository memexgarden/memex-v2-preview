import { Effect } from "effect";
import { SAVE_INSUFFICIENT_CREDITS_ERROR_CODE } from "@app/common/features/entitlements/types";
import type { SaveContentItemInput } from "@app/common/features/page-interactions/handlers/types";
import type { TagEntity } from "@app/common/features/page-interactions/types";
import type { SaveXSyncBatch, XSyncFeed } from "../types";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { attemptWrite } from "../../core/utils/attempt";
import { XSyncInsufficientCreditsError } from "./x-sync-insufficient-credits-error";

export interface SpecialTagDeps {
  storage: {
    pageInteractions: Pick<
      FunctionHandlerDeps["storage"]["pageInteractions"],
      "getOrCreateSpecialTagByType"
    >;
  };
}

export function getSpecialTag(
  deps: SpecialTagDeps,
  userId: string,
  feed: XSyncFeed,
): Effect.Effect<TagEntity, unknown> {
  return attemptWrite(() =>
    deps.storage.pageInteractions.getOrCreateSpecialTagByType(userId, feed),
  );
}

export function saveItems({
  userId,
  items,
  saveBatch,
}: {
  userId: string;
  items: SaveContentItemInput[];
  saveBatch: SaveXSyncBatch;
}): Effect.Effect<number, unknown> {
  if (items.length === 0) {
    return Effect.succeed(0);
  }

  return attemptWrite(() => saveBatch({ userId, items })).pipe(
    Effect.flatMap(({ results }) => {
      const failed = results.flatMap((result) => (result.ok ? [] : [result]));
      if (
        failed.some(
          ({ errorCode }) => errorCode === SAVE_INSUFFICIENT_CREDITS_ERROR_CODE,
        )
      ) {
        return Effect.fail(new XSyncInsufficientCreditsError());
      }
      return failed[0]
        ? Effect.fail(new Error(`Failed to save X items: ${failed[0].error}`))
        : Effect.succeed(items.length);
    }),
  );
}
