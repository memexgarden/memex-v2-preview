import { isFetchTransportError } from "@/features/core/utils/is-fetch-transport-error";
import { sleep } from "@/features/core/utils/sleep";
import type { FailedUrlInboxEntry } from "@app/common/features/page-interactions/types";
import type { OperationContext } from "./operation-context";
import { requireCurrentUserId } from "./require-current-user-id";

export async function listFailedUrlInboxEntries(
  ctx: OperationContext,
): Promise<FailedUrlInboxEntry[]> {
  const userId = (await ctx.deps.services.auth.getCurrentUser())?.uid;
  if (!userId) {
    throw new Error("User ID is required");
  }

  return ctx.deps.storage.pageInteractions.listFailedUrlInboxEntries(userId);
}

export async function upsertFailedUrlInboxEntry(
  ctx: OperationContext,
  params: {
    url: string;
    normalized_url: string;
    content_type: FailedUrlInboxEntry["content_type"];
    source: FailedUrlInboxEntry["source"];
    failure_code?: string;
    failure_message: string;
    expectedUserId?: string;
  },
): Promise<FailedUrlInboxEntry> {
  const { expectedUserId, ...entry } = params;
  const userId = await requireCurrentUserId(ctx.deps, expectedUserId);

  return ctx.deps.storage.pageInteractions.upsertFailedUrlInboxEntry({
    ...entry,
    userId,
  });
}

export async function deleteFailedUrlInboxEntry(
  ctx: OperationContext,
  params: { id: string },
): Promise<void> {
  const userId = (await ctx.deps.services.auth.getCurrentUser())?.uid;
  if (!userId) {
    throw new Error("User ID is required");
  }

  for (let attempt = 0; ; attempt += 1) {
    try {
      await ctx.deps.storage.pageInteractions.deleteFailedUrlInboxEntry({
        ...params,
        userId,
      });
      return;
    } catch (error) {
      if (attempt >= 2 || !isFetchTransportError(error)) {
        throw error;
      }
      await sleep(500 * 2 ** attempt);
    }
  }
}

export async function deleteFailedUrlInboxEntryByNormalizedUrl(
  ctx: OperationContext,
  params: {
    normalizedUrl: string;
    expectedUserId?: string;
  },
): Promise<void> {
  const userId = await requireCurrentUserId(ctx.deps, params.expectedUserId);

  await ctx.deps.storage.pageInteractions.deleteFailedUrlInboxEntryByNormalizedUrl(
    {
      normalizedUrl: params.normalizedUrl,
      userId,
    },
  );
}

/** Stops this device from sending the failed save of a page again. */
export async function discardQueuedPageSaves(
  ctx: OperationContext,
  params: { normalizedUrl: string },
): Promise<void> {
  const userId = await requireCurrentUserId(ctx.deps);

  await ctx.deps.storage.saveOutbox.deletePageSaves({
    normalizedUrl: params.normalizedUrl,
    publicOrigin: ctx.deps.services.runtimeConfig.publicOrigin,
    userId,
  });
}
