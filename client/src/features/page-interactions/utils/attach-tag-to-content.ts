import { saveCurrentPage } from "./get-or-create-page";
import { getContentIdForUrl } from "@app/common/features/core/utils/content/content-entity-utils";
import { sleep } from "@/features/core/utils/sleep";
import type {
  ContentEntity,
  ContentType,
} from "@app/common/features/page-interactions/types";
import type {
  OperationContext,
  PageInteractionsBackgroundDeps,
} from "./operation-context";
import {
  TagAttachTargetNotReadyError,
  isRetryableTagAttachError,
} from "./tag-attach-retry";

const TAG_ATTACH_RETRY_DELAY_MS = 5_000;
const TAG_ATTACH_MAX_RETRIES = 10;

/** An operation context with the tag usage and page save that tagging needs. */
export interface TagAttachContext extends OperationContext {
  recordTagUsage: (tagId: string) => Promise<void>;
}

async function resolveTagAttachContentEntityId(
  deps: PageInteractionsBackgroundDeps,
  params: {
    userId: string;
    targetId: string;
    url?: string;
    externalId?: ContentEntity["external_id"];
    savedId?: string;
  },
): Promise<string> {
  const candidateIds = new Set(
    [params.targetId, params.savedId].filter(
      (value): value is string => !!value && !value.includes("://"),
    ),
  );

  for (const candidateId of candidateIds) {
    const contentEntityId =
      await deps.storage.pageInteractions.findContentEntityId(candidateId, {
        user_id: params.userId,
      });

    if (contentEntityId) {
      return contentEntityId;
    }
  }

  const resolvedExternalId =
    params.externalId ??
    (params.url ? getContentIdForUrl(params.url) : undefined);

  if (!resolvedExternalId) {
    throw new TagAttachTargetNotReadyError(
      `Content entity not found for content ${params.targetId}`,
    );
  }

  const contentEntity =
    await deps.storage.pageInteractions.findPageEntityByExternalId(
      resolvedExternalId,
      { user_id: params.userId },
    );

  if (contentEntity?.id) {
    return contentEntity.id;
  }

  throw new TagAttachTargetNotReadyError(
    `Content entity not found for content ${params.targetId}`,
  );
}

async function maybeStartTagTargetSave(
  ctx: TagAttachContext,
  params: {
    saveAlreadyStarted: boolean;
    startSaveIfMissing: boolean;
  },
): Promise<boolean> {
  if (!params.startSaveIfMissing || params.saveAlreadyStarted) {
    return params.saveAlreadyStarted;
  }

  void saveCurrentPage(ctx).catch(() => undefined);
  return true;
}

export async function attachTagToContentWithRetry(
  ctx: TagAttachContext,
  params: {
    userId: string;
    targetId: string;
    tagId: string;
    name?: string;
    url?: string;
    externalId?: ContentEntity["external_id"];
    savedId?: string;
    contentType?: ContentType;
    startSaveIfMissing: boolean;
    retryIfTargetNotReady?: boolean;
  },
): Promise<ContentEntity> {
  let lastError: Error | undefined;
  let saveStarted = false;

  for (let attempt = 0; attempt <= TAG_ATTACH_MAX_RETRIES; attempt += 1) {
    if (attempt > 0) {
      await sleep(TAG_ATTACH_RETRY_DELAY_MS);
    }

    try {
      const resolvedContentEntityId = await resolveTagAttachContentEntityId(
        ctx.deps,
        {
          userId: params.userId,
          targetId: params.targetId,
          url: params.url,
          externalId: params.externalId,
          savedId: params.savedId,
        },
      );
      if (params.startSaveIfMissing) {
        await ctx.deps.services.cloudFunctions.callFunction(
          "save-user-library-entry",
          {
            contentEntityId: resolvedContentEntityId,
          },
        );
      }
      const updatedContentEntity =
        await ctx.deps.storage.pageInteractions.addTagToContentEntity(
          resolvedContentEntityId,
          params.tagId,
          { user_id: params.userId },
        );

      await ctx.recordTagUsage(params.tagId);
      ctx.events.emitDetached({
        type: "entityUpdated",
        entity: updatedContentEntity,
      });

      return updatedContentEntity;
    } catch (error) {
      const normalizedError =
        error instanceof Error
          ? error
          : new Error(
              error != null &&
                typeof error === "object" &&
                "message" in error &&
                typeof error.message === "string"
                ? error.message
                : String(error),
              { cause: error },
            );
      lastError = normalizedError;

      if (
        !isRetryableTagAttachError(error, {
          retryIfTargetNotReady: params.retryIfTargetNotReady ?? true,
        })
      ) {
        ctx.deps.services.errorHandling.captureError(normalizedError, {
          context: "page-interactions:attach-tag-to-content",
          errorClass: "red",
        });
        throw normalizedError;
      }

      saveStarted = await maybeStartTagTargetSave(ctx, {
        saveAlreadyStarted: saveStarted,
        startSaveIfMissing: params.startSaveIfMissing,
      });

      if (attempt === TAG_ATTACH_MAX_RETRIES) {
        ctx.deps.services.errorHandling.captureError(normalizedError, {
          context: "page-interactions:attach-tag-to-content",
          errorClass: "red",
        });
        throw normalizedError;
      }
    }
  }

  throw lastError ?? new Error("Failed to attach tag to content");
}
