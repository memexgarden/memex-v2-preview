import { SAVE_INSUFFICIENT_CREDITS_ERROR_CODE } from "@app/common/features/entitlements/save-insufficient-credits-error";
import type { SaveContentItemInput } from "@app/common/features/page-interactions/cloud-functions/types";
import type { TagEntity } from "@app/common/features/page-interactions/types";
import type { SaveXSyncBatch, XSyncFeed } from "../types";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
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
): Promise<TagEntity> {
  return deps.storage.pageInteractions.getOrCreateSpecialTagByType(
    userId,
    feed,
  );
}

export async function saveItems({
  userId,
  items,
  saveBatch,
}: {
  userId: string;
  items: SaveContentItemInput[];
  saveBatch: SaveXSyncBatch;
}): Promise<number> {
  if (items.length === 0) {
    return 0;
  }

  const output = await saveBatch({ userId, items });
  const failed = output.results.filter((result) => !result.ok);
  if (
    failed.some(
      (result) =>
        !result.ok && result.errorCode === SAVE_INSUFFICIENT_CREDITS_ERROR_CODE,
    )
  ) {
    throw new XSyncInsufficientCreditsError();
  }
  const firstFailure = failed[0];
  if (firstFailure && !firstFailure.ok) {
    throw new Error(`Failed to save X items: ${firstFailure.error}`);
  }

  return items.length;
}
