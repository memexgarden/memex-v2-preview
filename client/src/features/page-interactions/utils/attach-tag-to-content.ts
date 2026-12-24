import { saveCurrentPageEffect } from "./get-or-create-page";
import { getContentIdForUrl } from "@app/common/features/core/utils/content/content-entity-utils";
import { Cause, Effect, Schedule } from "effect";
import { requireCurrentUserId } from "./require-current-user-id";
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

function tryAsync<A>(run: () => Promise<A>) {
  return Effect.tryPromise({ try: run, catch: (error) => error });
}

function normalizeError(error: unknown): Error {
  if (error instanceof Error) return error;
  const message =
    error != null &&
    typeof error === "object" &&
    "message" in error &&
    typeof error.message === "string"
      ? error.message
      : String(error);
  return new Error(message, { cause: error });
}

const resolveTagAttachContentEntityId = Effect.fnUntraced(function* (
  deps: PageInteractionsBackgroundDeps,
  params: {
    userId: string;
    targetId: string;
    url?: string;
    externalId?: ContentEntity["external_id"];
    savedId?: string;
  },
) {
  const candidateIds = new Set(
    [params.targetId, params.savedId].filter(
      (value): value is string => !!value && !value.includes("://"),
    ),
  );

  for (const candidateId of candidateIds) {
    const contentEntityId = yield* tryAsync(() =>
      deps.storage.pageInteractions.findContentEntityId(candidateId, {
        user_id: params.userId,
      }),
    );

    if (contentEntityId) {
      return contentEntityId;
    }
  }

  const resolvedExternalId =
    params.externalId ??
    (params.url ? getContentIdForUrl(params.url) : undefined);

  if (resolvedExternalId) {
    const entity = yield* tryAsync(() =>
      deps.storage.pageInteractions.findPageEntityByExternalId(
        resolvedExternalId,
        { user_id: params.userId },
      ),
    );
    if (entity?.id) return entity.id;
  }

  return yield* Effect.fail(
    new TagAttachTargetNotReadyError(
      `Content entity not found for content ${params.targetId}`,
    ),
  );
});

function startTargetSave(ctx: TagAttachContext, userId: string) {
  // This submitted write can finish after the tag request settles.
  return Effect.forkDetach(
    saveCurrentPageEffect(ctx, undefined, userId).pipe(
      Effect.catch((cause) =>
        Effect.sync(() => {
          ctx.deps.services.errorHandling.captureError(normalizeError(cause), {
            context: "page-interactions:save-tag-target",
            errorClass: "yellow",
          });
        }),
      ),
    ),
    { startImmediately: true },
  );
}

interface TagAttachParams {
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
}

export function attachTagToContentWithRetry(
  ctx: TagAttachContext,
  params: TagAttachParams,
): Promise<ContentEntity> {
  return Effect.runPromise(attachTagToContentEffect(ctx, params));
}

export function attachTagToContentEffect(
  ctx: TagAttachContext,
  params: TagAttachParams,
): Effect.Effect<ContentEntity, Error> {
  const { userId, tagId, startSaveIfMissing } = params;
  const checkAccount = tryAsync(() => requireCurrentUserId(ctx.deps, userId));
  const retryable = (error: unknown) =>
    isRetryableTagAttachError(error, {
      retryIfTargetNotReady: params.retryIfTargetNotReady ?? true,
    });

  return Effect.gen(function* () {
    let saveStarted = false;
    let provisionedId: string | undefined;

    const attempt = Effect.gen(function* () {
      yield* checkAccount;
      const id =
        provisionedId ??
        (yield* resolveTagAttachContentEntityId(ctx.deps, params));
      if (startSaveIfMissing && !provisionedId) {
        yield* checkAccount;
        yield* tryAsync(() =>
          ctx.deps.services.cloudFunctions.callFunction(
            "save-user-library-entry",
            { contentEntityId: id },
          ),
        );
        provisionedId = id;
      }
      yield* checkAccount;
      // Only a rejected write has a retryable error. The unique key makes a repeat safe.
      return yield* tryAsync(() =>
        ctx.deps.storage.pageInteractions.addTagToContentEntity(id, tagId, {
          user_id: userId,
        }),
      );
    });

    const saveMissingTarget = Effect.gen(function* () {
      yield* checkAccount;
      saveStarted = true;
      yield* startTargetSave(ctx, userId);
    });

    const entity = yield* attempt.pipe(
      Effect.tapError((error) =>
        startSaveIfMissing && !saveStarted && !provisionedId && retryable(error)
          ? saveMissingTarget
          : Effect.void,
      ),
      Effect.retry({
        while: retryable,
        times: TAG_ATTACH_MAX_RETRIES,
        schedule: Schedule.spaced(TAG_ATTACH_RETRY_DELAY_MS),
      }),
    );

    yield* checkAccount;
    yield* tryAsync(() => ctx.recordTagUsage(tagId));
    yield* checkAccount;
    ctx.events.emitDetached({ type: "entityUpdated", entity });
    return entity;
  }).pipe(
    Effect.catchCause((cause) => {
      const error = normalizeError(Cause.squash(cause));
      ctx.deps.services.errorHandling.captureError(error, {
        context: "page-interactions:attach-tag-to-content",
        errorClass: "red",
      });
      return Effect.fail(error);
    }),
  );
}
