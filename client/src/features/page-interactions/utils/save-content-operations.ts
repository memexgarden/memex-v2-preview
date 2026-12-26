import { hasSlowReference } from "@app/common/features/page-interactions/handlers/types";
import { isReadOnlyDemoAccountError } from "@app/common/features/core/utils/read-only-demo-error";
import { isSaveCreditsErrorCode } from "@app/common/features/core/utils/billing/save-credits-error-code";
import { waitForStoredNote } from "@/features/core/utils/stored-note-wait";
import { Deferred, Effect, Result } from "effect";
import { readAccountAccessToken } from "@/features/core/utils/require-current-account";
import type {
  SaveContentBatchInput,
  SaveContentBatchOutput,
  SaveContentBatchResult,
  SaveContentInput,
  SaveContentFunctionInput,
  SaveContentFunctionOutput,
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
import { readJobStatus } from "./content-processing-operations";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import type { OperationContext } from "./operation-context";
import { requireCurrentUserId } from "./require-current-user-id";
import { normalizeSaveContentOutputForClient } from "./save-content-output";
import {
  clearSavedRequest,
  enqueueFailedSaveRequest,
  getSaveErrorCode,
  holdSaveRequest,
  publishSaveEvents,
  releaseSaveRequest,
  reportUnqueuedSave,
  reportFailure,
  stageSaveRequest,
  withAnnotationWrite,
} from "./save-outbox";

type SaveContext = Pick<OperationContext, "deps" | "events" | "getRunSignal">;

const tryAsync = <A>(run: () => Promise<A>) =>
  Effect.tryPromise({ try: run, catch: (error) => error });

interface SubmitSaveOptions<Input extends SaveContentFunctionInput> {
  expectedUserId?: string;
  retryPayload?: SaveContentItemInput;
  draftSavedAt?: number;
  /** Sends nothing when the save cannot be queued first. */
  requiresQueue?: boolean;
  /** An error here counts as a failure of the save, so its outbox row stays. */
  confirm?: (
    result: SaveContentFunctionOutput<Input>,
  ) => Effect.Effect<void, unknown>;
  /** Runs before the accepted save leaves the outbox. */
  onAccepted?: (
    result: SaveContentFunctionOutput<Input>,
    userId: string,
  ) => Effect.Effect<void>;
}

// The background command owns dispatch and the outbox row, even if the RPC
// caller disconnects. Only publication depends on the current run.
function submitSave<Input extends SaveContentFunctionInput>(
  ctx: SaveContext,
  payload: Input,
  options: SubmitSaveOptions<Input> = {},
) {
  return Effect.gen(function* () {
    const { deps } = ctx;
    const userId =
      options.expectedUserId ??
      (yield* tryAsync(() => requireCurrentUserId(deps)));
    const accessToken = yield* readAccountAccessToken(
      deps.services.auth,
      userId,
    );
    const queued = {
      payload: options.retryPayload ?? payload,
      source: "items" in payload ? "batch-save" : "direct-save",
      userId,
      draftSavedAt: options.draftSavedAt,
    } as const;
    const stage = yield* Effect.result(stageSaveRequest(deps, queued));
    if (Result.isFailure(stage)) {
      if (options.requiresQueue) return yield* Effect.fail(stage.failure);
      // Without storage the save still goes out, as it has no other way.
      reportUnqueuedSave(deps, stage.failure);
    }
    const rowId = Result.isSuccess(stage) ? stage.success.id : undefined;
    const send = Effect.gen(function* () {
      const reply = yield* Effect.result(
        tryAsync(() =>
          deps.services.cloudFunctions.callFunction(
            "save-content-entity",
            payload,
            { accessToken },
          ),
        ).pipe(
          Effect.tap((result) => options.confirm?.(result) ?? Effect.void),
        ),
      );
      if (Result.isSuccess(reply)) {
        if (options.onAccepted)
          yield* options.onAccepted(reply.success, userId);
        if (rowId) yield* clearSavedRequest(deps, rowId);
        return { result: reply.success, userId };
      }
      const error = reply.failure;
      const errorCode = getSaveErrorCode(error);
      const discard = rowId
        ? deps.storage.saveOutbox.deleteSaveRequest(rowId)
        : Effect.void;
      if (
        isSaveCreditsErrorCode(errorCode) ||
        (options.retryPayload && isReadOnlyDemoAccountError(error))
      ) {
        yield* discard;
      } else if (rowId) {
        yield* releaseSaveRequest(deps, { id: rowId, error });
      } else {
        yield* enqueueFailedSaveRequest(deps, { ...queued, errorCode });
      }
      return yield* Effect.fail(error);
    });
    return yield* rowId ? holdSaveRequest(deps, rowId, send) : send;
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
      onAccepted: ({ results }, userId) =>
        Effect.forEach(
          results,
          (item, index) =>
            !item.ok && params.items[index]
              ? enqueueFailedSaveRequest(ctx.deps, {
                  payload: params.items[index],
                  source: "batch-save",
                  userId,
                  errorCode: item.errorCode,
                })
              : Effect.void,
          { discard: true },
        ),
    });
    const results: SaveContentBatchOutput["results"] = [];
    const events: PageInteractionsEvent[] = [];
    for (const item of result.results) {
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

/**
 * Answers when the server has stored the note, or with a receipt when that can
 * take minutes. After a receipt the save goes on here: the copies of the text
 * stay on this device, and the next save of the note waits, until the server
 * has stored it.
 */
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
  },
): Promise<SaveContentOutput | SaveContentReceiptOutput | void> {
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

  const payload = hasSlowReference(params.unsavedReferences)
    ? { ...basePayload, responseMode: "receipt" as const }
    : basePayload;
  const { deps } = ctx;
  type Answer = SaveContentOutput | SaveContentReceiptOutput;
  const save = (answer: Deferred.Deferred<Answer, unknown>) =>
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
          const { result } = yield* submitSave(ctx, payload, {
            expectedUserId: userId,
            retryPayload: basePayload,
            draftSavedAt,
            // An older queued revision could replace the text of this one.
            requiresQueue: rows.length > 0,
            confirm: (saved) =>
              "processingRequestId" in saved
                ? Deferred.succeed(answer, saved).pipe(
                    Effect.andThen(
                      waitForStoredNote(
                        {
                          // The outbox owns confirmation after the receipt.
                          getContentProcessingJobStatus: ({ jobId }) =>
                            runBoundaryEffect(
                              tryAsync(() =>
                                requireCurrentUserId(deps, userId),
                              ).pipe(
                                Effect.andThen(() =>
                                  readJobStatus(ctx, { jobId, userId }),
                                ),
                              ),
                            ),
                        },
                        saved.processingRequestId,
                      ),
                    ),
                  )
                : Effect.void,
          });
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
    });
  return Effect.runPromise(
    Effect.gen(function* () {
      const answer = yield* Deferred.make<Answer, unknown>();
      // The save outlives its caller, which can have the receipt already.
      yield* save(answer).pipe(
        // The caller reports a failure that comes instead of an answer.
        Effect.tapError((error) =>
          Effect.map(Deferred.isDone(answer), (isAnswered) => {
            if (isAnswered)
              reportFailure(deps, "page-interactions:slow-note-save", error);
          }),
        ),
        Effect.onExit((exit) => Deferred.done(answer, exit)),
        Effect.forkDetach({ startImmediately: true, uninterruptible: true }),
      );
      return yield* Deferred.await(answer);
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
