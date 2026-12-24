import type { XKeySourceDeps } from "./x-key-source";
import {
  X_SYNC_BOOKMARK_IMPORT_LIMIT,
  X_SYNC_IMPORT_FEEDS,
  type XSyncImportEstimate,
  type XSyncImportFeed,
} from "@app/common/features/x-sync/types";
import { authorize } from "./x-key-source";

const X_OWNED_READ_USD = 0.001;
const HOSTED_OWN_KEY_CREDITS_PER_ITEM = 0.5;

type XImportEstimateDeps = XKeySourceDeps & { isSelfHosted: boolean };

export async function getImportEstimate(
  deps: XImportEstimateDeps,
  userId: string,
): Promise<XSyncImportEstimate> {
  const connection = await deps.storage.xSync.getConnection(userId);
  if (connection?.authMode !== "own_keys") {
    throw new Error("Importing requires your own X API keys");
  }
  if (!connection.enabled) {
    throw new Error("X sync is off. Reconnect X first");
  }

  const account = await deps.services.xSync.getAccount(
    await authorize(deps, connection),
  );
  const counts: Record<
    XSyncImportFeed,
    { count: number; isUpperLimit: boolean }
  > = {
    bookmark: {
      count: X_SYNC_BOOKMARK_IMPORT_LIMIT,
      isUpperLimit: true,
    },
    like: { count: account.likeCount, isUpperLimit: false },
    post: { count: account.postCount, isUpperLimit: true },
    following: { count: account.followingCount, isUpperLimit: false },
    follower: { count: account.followersCount, isUpperLimit: false },
  };
  const creditsPerItem = deps.isSelfHosted
    ? 0
    : HOSTED_OWN_KEY_CREDITS_PER_ITEM;

  return {
    items: X_SYNC_IMPORT_FEEDS.map((feed) => ({
      feed,
      ...counts[feed],
      xCostUsd: counts[feed].count * X_OWNED_READ_USD,
      memexCredits: counts[feed].count * creditsPerItem,
    })),
  };
}
