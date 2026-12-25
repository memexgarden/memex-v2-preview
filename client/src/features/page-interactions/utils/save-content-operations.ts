import { isReadOnlyDemoAccountError } from "@app/common/features/core/utils/read-only-demo-error";
import { Effect, Result } from "effect";
import { readAccountAccessToken } from "@/features/core/utils/require-current-account";
import type {
  SaveContentBatchInput,
  SaveContentBatchOutput,
  SaveContentBatchResult,
  SaveContentInput,
  SaveContentFunctionInput,
  SaveContentItemInput,
  SaveContentOutput,
  SaveContentReceiptInput,
  SaveContentReceiptOutput,
  SaveContentUnsavedReference,
} from "@app/common/features/page-interactions/handlers/types";
import type {
  AnnotationEntity,
  ContentEntity,
  SelectorEntity,
} from "@app/common/features/page-interactions/types";
import type {
  CurrentWindowTabImportOutput,
  PageInteractionsEvent,
  SaveContentBatchForCurrentAccount,
  SaveContentForCurrentAccount,
  SaveContentReceiptForCurrentAccount,
  SavedContentEntityWithJob,
} from "../logic/types";
import type { SupportedCurrentWindowTabImportPreview } from "../services/types";
import { normalizeContentEntityForClient } from "./normalize-content-entity";
import type { OperationContext } from "./operation-context";
import { requireCurrentUserId } from "./require-current-user-id";
import { normalizeSaveContentOutputForClient } from "./save-content-output";
import {
  clearSavedAnnotation,
  enqueueFailedSaveRequest,
  getSaveErrorCode,
  publishSaveEvents,
  stageAnnotationRevision,
  withAnnotationWrite,
} from "./save-outbox";

type SaveContext = Pick<OperationContext, "deps" | "events" | "getRunSignal">;

const tryAsync = <A>(run: () => Promise<A>) =>
  Effect.tryPromise({ try: run, catch: (error) => error });

// The background command owns dispatch and the outbox transfer, even if
// the RPC caller disconnects. Only publication depends on the current run.
function submitSave<Input extends SaveContentFunctionInput>(
  ctx: SaveContext,
  payload: Input,
  options: {
    expectedUserId?: string;
    retryPayload?: SaveContentItemInput;
    /** Queues a failed save for `expectedUserId` also after an account change. */
    keepFailedSave?: boolean;
    draftSavedAt?: number;
  } = {},
) {
  return Effect.gen(function* () {
    const { deps } = ctx;
    const userId =
      options.expectedUserId ??
      (yield* Effect.tryPromise({
        try: () => requireCurrentUserId(deps),
        catch: (error) => error,
      }));
    const accessToken = yield* readAccountAccessToken(
      deps.services.auth,
      userId,
    );
    const reply = yield* Effect.result(
      Effect.tryPromise({
        try: () =>
          deps.services.cloudFunctions.callFunction(
            "save-content-entity",
            payload,
            { accessToken },
          ),
        catch: (error) => error,
      }),
    );
    if (Result.isFailure(reply)) {
      if (
        options.expectedUserId !== undefined &&
        !options.retryPayload &&
        !options.keepFailedSave
      ) {
        yield* Effect.tryPromise({
          try: () => requireCurrentUserId(deps, userId),
          catch: (error) => error,
        });
      }
      if (options.retryPayload && isReadOnlyDemoAccountError(reply.failure))
        return yield* Effect.fail(reply.failure);
      yield* enqueueFailedSaveRequest(deps, {
        payload: options.retryPayload ?? payload,
        source: "items" in payload ? "batch-save" : "direct-save",
        userId,
        errorCode: getSaveErrorCode(reply.failure),
        draftSavedAt: options.draftSavedAt,
      });
      return yield* Effect.fail(reply.failure);
    }
    return { result: reply.success, userId };
  });
}

export function saveContentEntity(
  ctx: SaveContext,
  params: SaveContentReceiptForCurrentAccount,
): Promise<SaveContentReceiptOutput>;
export function saveContentEntity(
  ctx: SaveContext,
  params: SaveContentForCurrentAccount,
): Promise<SavedContentEntityWithJob>;
export function saveContentEntity(
  ctx: SaveContext,
  entity: ContentEntity,
): Promise<SavedContentEntityWithJob>;
export function saveContentEntity(
  ctx: SaveContext,
  input:
    | SaveContentReceiptForCurrentAccount
    | SaveContentForCurrentAccount
    | ContentEntity,
): Promise<SavedContentEntityWithJob | SaveContentReceiptOutput>;
export function saveContentEntity(
  ctx: SaveContext,
  input:
    | SaveContentReceiptForCurrentAccount
    | SaveContentForCurrentAccount
    | ContentEntity,
): Promise<SavedContentEntityWithJob | SaveContentReceiptOutput> {
  return Effect.runPromise(
    Effect.gen(function* () {
      if (isSaveContentReceiptInput(input)) {
        const { expectedUserId, ...receipt } = input;
        return expectedUserId === undefined
          ? (yield* submitSave(ctx, receipt)).result
          : yield* saveContentReceiptEffect(ctx, receipt, expectedUserId);
      }
      return yield* saveContentEntityEffect(
        ctx,
        "data" in input ? input : { data: input },
      );
    }),
  );
}

export function saveContentEntityEffect(
  ctx: SaveContext,
  { expectedUserId, ...params }: SaveContentForCurrentAccount,
): Effect.Effect<SavedContentEntityWithJob, unknown> {
  const signal = ctx.getRunSignal();
  return Effect.gen(function* () {
    const { result, userId } = yield* submitSave(ctx, params, {
      expectedUserId,
    });
    const entity = normalizeSaveContentOutputForClient(result);
    yield* publishSaveEvents({
      ctx,
      signal,
      userId,
      expectedUserId,
      events: [
        { type: result.isNew ? "entityCreated" : "entityUpdated", entity },
      ],
    });
    return entity;
  });
}

/**
 * Saves for one account. After an account change it gives no receipt. A save
 * that fails stays in the outbox of its account.
 */
export function saveContentReceiptEffect(
  ctx: SaveContext,
  input: SaveContentReceiptInput,
  expectedUserId: string,
): Effect.Effect<SaveContentReceiptOutput, unknown> {
  return Effect.gen(function* () {
    const { result } = yield* submitSave(ctx, input, {
      expectedUserId,
      keepFailedSave: true,
    });
    yield* tryAsync(() => requireCurrentUserId(ctx.deps, expectedUserId));
    return result;
  });
}

function isSaveContentReceiptInput(
  input:
    SaveContentReceiptForCurrentAccount | SaveContentItemInput | ContentEntity,
): input is SaveContentReceiptForCurrentAccount {
  return "data" in input && input.responseMode === "receipt";
}

export function saveContentEntityBatch(
  ctx: OperationContext,
  input: SaveContentBatchForCurrentAccount,
): Promise<SaveContentBatchOutput> {
  return Effect.runPromise(saveContentEntityBatchEffect(ctx, input));
}

function saveContentEntityBatchEffect(
  ctx: OperationContext,
  { expectedUserId, ...params }: SaveContentBatchForCurrentAccount,
): Effect.Effect<SaveContentBatchOutput, unknown> {
  const signal = ctx.getRunSignal();
  return Effect.gen(function* () {
    const { result, userId } = yield* submitSave(ctx, params, {
      expectedUserId,
    });
    const results: SaveContentBatchOutput["results"] = [];
    const events: PageInteractionsEvent[] = [];
    for (const [index, item] of result.results.entries()) {
      if (!item.ok && params.items[index]) {
        yield* enqueueFailedSaveRequest(ctx.deps, {
          payload: params.items[index],
          source: "batch-save",
          userId,
          errorCode: item.errorCode,
        });
      }
      if (!item.ok || "queued" in item) {
        results.push(item);
        continue;
      }
      const entity = normalizeContentEntityForClient(item.entity);
      events.push({
        type: item.isNew ? "entityCreated" : "entityUpdated",
        entity,
      });
      results.push({ ...item, entity });
    }
    yield* publishSaveEvents({ ctx, signal, userId, events });
    return {
      ...(result.bulkImport ? { bulkImport: result.bulkImport } : {}),
      results,
    };
  });
}

/** Saves the tabs for the account that is signed in when the import starts. */
export function saveCurrentWindowTabs(
  ctx: OperationContext,
  params: {
    tabIds: number[];
    tagNames?: string[];
  },
): Promise<CurrentWindowTabImportOutput> {
  const requestedTabIds = new Set(params.tabIds);
  const tagNames = [
    ...new Set(
      (params.tagNames ?? [])
        .map((tagName) => tagName.trim())
        .filter((tagName) => tagName.length > 0),
    ),
  ];
  return Effect.runPromise(
    Effect.gen(function* () {
      const userId = yield* tryAsync(() => requireCurrentUserId(ctx.deps));
      const preview =
        yield* ctx.deps.services.pageInteractions.getCurrentWindowTabImportPreview(
          ctx.getCallingTabId(),
        );
      const supportedTabs = preview.supportedTabs.filter((tab) =>
        requestedTabIds.has(tab.tabId),
      );
      if (supportedTabs.length === 0) {
        return { results: [], acceptedTabIds: [] };
      }

      const items = yield* Effect.forEach(
        supportedTabs,
        (tab) => readTabItem(ctx, tab, tagNames),
        { concurrency: "unbounded" },
      );
      const result = yield* saveContentEntityBatchEffect(ctx, {
        items,
        expectedUserId: userId,
      });
      yield* tryAsync(() => requireCurrentUserId(ctx.deps, userId));
      return {
        ...result,
        acceptedTabIds: supportedTabs.flatMap((tab, index) =>
          result.results[index]?.ok ? [tab.tabId] : [],
        ),
      };
    }),
  );
}

function readTabItem(
  ctx: OperationContext,
  tab: SupportedCurrentWindowTabImportPreview,
  tagNames: string[],
): Effect.Effect<SaveContentItemInput, unknown> {
  return Effect.gen(function* () {
    const data =
      yield* ctx.deps.services.pageInteractions.getPageEntityDataFromTab(
        tab.tabId,
      );
    const url = data.url ?? tab.url;
    const title = data.title ?? tab.title;
    if (tagNames.length === 0) return { data: { ...data, url, title } };
    return {
      data: {
        url,
        title,
        ...(data.description != null ? { description: data.description } : {}),
        ...(data.image_url != null ? { image_url: data.image_url } : {}),
        ...(data.html != null ? { html: data.html } : {}),
      },
      tags: tagNames,
    };
  });
}

export async function saveSelector(
  ctx: OperationContext,
  params: {
    selector: SelectorEntity;
    sourceContentId?: string;
  },
): Promise<void> {
  await ctx.deps.services.cloudFunctions.callFunction("save-content-entity", {
    data: params.selector,
    sourceContentId: params.sourceContentId,
  });
}

export async function saveSelectors(
  ctx: OperationContext,
  params: {
    selectors: Array<{
      selector: SelectorEntity;
      sourceContentId?: string;
    }>;
  },
): Promise<SaveContentBatchResult[]> {
  const payload: SaveContentBatchInput = {
    items: params.selectors.map(({ selector, sourceContentId }) => ({
      data: selector,
      sourceContentId,
    })),
  };
  const result = await ctx.deps.services.cloudFunctions.callFunction(
    "save-content-entity",
    payload,
  );

  return result.results;
}

export function saveAnnotationWithRelationships(
  ctx: OperationContext,
  params: {
    expectedUserId?: string;
    draftSavedAt?: number;
    retrySavedAt?: number;
    annotationId: string;
    annotationMetadata: Record<string, unknown>;
    relatedContentIds?: string[];
    sourceContentExternalId?: string;
    unsavedReferences?: SaveContentUnsavedReference[];
    publicToken?: string;
    sharedResourceId?: string;
    tag_ids: string[];
    isUpdate: boolean;
    waitForPersistence?: boolean;
  },
): Promise<SaveContentOutput | SaveContentReceiptOutput | void> {
  const shouldUseReceiptMode =
    !params.waitForPersistence && Boolean(params.unsavedReferences?.length);
  const basePayload = {
    publicToken: params.publicToken,
    sharedResourceId: params.sharedResourceId,
    data: {
      id: params.annotationId,
      type: "annotation",
      ...params.annotationMetadata,
      tag_ids: params.tag_ids,
    },
    relatedContentIds: params.relatedContentIds,
    ...(params.unsavedReferences?.length
      ? { unsavedReferences: params.unsavedReferences }
      : {}),
    sourceContentExternalId: params.sourceContentExternalId,
  } satisfies SaveContentInput;

  const payload = shouldUseReceiptMode
    ? { ...basePayload, responseMode: "receipt" as const }
    : basePayload;
  const { deps } = ctx;
  return Effect.runPromise(
    Effect.gen(function* () {
      const userId = yield* Effect.tryPromise({
        try: () => requireCurrentUserId(deps, params.expectedUserId),
        catch: (error) => error,
      });
      const key = { userId, annotationId: params.annotationId };
      return yield* withAnnotationWrite(deps, key, (rows) =>
        Effect.gen(function* () {
          yield* Effect.tryPromise({
            try: () => requireCurrentUserId(deps, userId),
            catch: (error) => error,
          });
          const savedAt = params.retrySavedAt;
          if (
            savedAt !== undefined &&
            !(yield* deps.annotationBackups.hasDraft({ ...key, savedAt }))
          ) {
            return yield* Effect.fail(
              new Error("The saved draft has changed."),
            );
          }
          const draftSavedAt = savedAt ?? params.draftSavedAt;
          const staged = rows.length
            ? yield* stageAnnotationRevision(deps, {
                payload: basePayload,
                userId,
                draftSavedAt,
              })
            : undefined;
          const { result } = yield* submitSave(ctx, payload, {
            expectedUserId: userId,
            retryPayload: basePayload,
            draftSavedAt,
          });
          if (staged) yield* clearSavedAnnotation(deps, staged.id);
          if (draftSavedAt !== undefined) {
            const removed = yield* Effect.result(
              deps.annotationBackups.removeDraft({
                ...key,
                savedAt: draftSavedAt,
              }),
            );
            if (Result.isFailure(removed))
              deps.services.errorHandling.captureError(
                removed.failure instanceof Error
                  ? removed.failure
                  : new Error(String(removed.failure)),
                {
                  context: "page-interactions:clear-note-backup",
                  errorClass: "yellow",
                },
              );
          }
          return result;
        }),
      );
    }),
  );
}

export function createAnnotation(
  ctx: OperationContext,
  annotation: Omit<AnnotationEntity, "created_at" | "updated_at">,
  targetContentId?: string,
) {
  return Effect.runPromise(
    Effect.as(submitSave(ctx, { data: annotation }), { id: annotation.id }),
  );
}

export function retryFailedUrlInboxEntry(
  ctx: OperationContext,
  params: {
    id: string;
  },
): Promise<ContentEntity> {
  const signal = ctx.getRunSignal();
  const { auth, cloudFunctions } = ctx.deps.services;
  return Effect.runPromise(
    Effect.gen(function* () {
      const userId = yield* tryAsync(() => requireCurrentUserId(ctx.deps));
      const accessToken = yield* readAccountAccessToken(auth, userId);
      const result = yield* tryAsync(() =>
        cloudFunctions.callFunction(
          "save-content-entity",
          {
            action: "retryFailedSaveContentProcessingRequest",
            processingRequestId: params.id,
          },
          { accessToken },
        ),
      );
      const entity = normalizeSaveContentOutputForClient(result);
      yield* publishSaveEvents({
        ctx,
        signal,
        userId,
        expectedUserId: userId,
        events: [
          { type: result.isNew ? "entityCreated" : "entityUpdated", entity },
        ],
      });
      return entity;
    }),
  );
}
