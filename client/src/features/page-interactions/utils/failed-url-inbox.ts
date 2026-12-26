import { Cause, Effect, Exit, Result, Schedule } from "effect";
import { isFetchTransportError } from "@/features/core/utils/is-fetch-transport-error";
import type { FailedUrlInboxEntry } from "@app/common/features/page-interactions/types";
import type { OperationContext } from "./operation-context";
import { requireCurrentUserId } from "./require-current-user-id";
import { withoutPageSaves } from "./without-page-saves";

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

const DELETE_RETRY_ATTEMPTS = 2;
const DELETE_RETRY_BASE_DELAY_MS = 500;

function deleteFailedUrlInboxEntryEffect(
  ctx: OperationContext,
  params: { id: string; expectedUserId?: string },
): Effect.Effect<void, unknown> {
  const entryId = params.id;
  return Effect.gen(function* () {
    const userId = yield* Effect.tryPromise({
      try: () => requireCurrentUserId(ctx.deps, params.expectedUserId),
      catch: (error) => error,
    });

    yield* Effect.tryPromise({
      try: () =>
        ctx.deps.storage.pageInteractions.deleteFailedUrlInboxEntry({
          id: entryId,
          userId,
        }),
      catch: (error) => error,
    }).pipe(
      Effect.retry({
        while: isFetchTransportError,
        times: DELETE_RETRY_ATTEMPTS,
        schedule: Schedule.exponential(DELETE_RETRY_BASE_DELAY_MS),
      }),
    );
  });
}

export async function deleteFailedUrlInboxEntry(
  ctx: OperationContext,
  params: { id: string; expectedUserId?: string },
  options?: { signal?: AbortSignal },
): Promise<void> {
  const signal = options?.signal;
  signal?.throwIfAborted();
  const exit = await Effect.runPromiseExit(
    deleteFailedUrlInboxEntryEffect(ctx, params),
    { signal },
  );
  signal?.throwIfAborted();
  if (Exit.isSuccess(exit)) return;
  const expected = Cause.findError(exit.cause);
  if (Result.isSuccess(expected)) throw expected.success;
  throw Cause.squash(exit.cause);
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
export function discardQueuedPageSaves(
  ctx: OperationContext,
  params: { normalizedUrl: string; expectedUserId?: string },
): Promise<void> {
  return Effect.runPromise(discardQueuedPageSavesEffect(ctx, params));
}

function discardQueuedPageSavesEffect(
  { deps }: OperationContext,
  {
    normalizedUrl,
    expectedUserId,
  }: { normalizedUrl: string; expectedUserId?: string },
): Effect.Effect<void, unknown> {
  return Effect.gen(function* () {
    const userId = yield* Effect.tryPromise({
      try: () => requireCurrentUserId(deps, expectedUserId),
      catch: (error) => error,
    });
    yield* deps.storage.saveOutbox.rewriteContentSaves({
      publicOrigin: deps.services.runtimeConfig.publicOrigin,
      rewrite: (payload) => withoutPageSaves(payload, normalizedUrl),
      userId,
    });
  });
}
