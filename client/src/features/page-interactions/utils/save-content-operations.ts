import { requireCurrentAccountAccessToken } from "@/features/auth/utils/require-current-account";
import type {
  SaveContentBatchInput,
  SaveContentBatchOutput,
  SaveContentBatchResult,
  SaveContentInput,
  SaveContentItemInput,
  SaveContentOutput,
  SaveContentReceiptInput,
  SaveContentReceiptOutput,
  SaveContentUnsavedReference,
} from "@app/common/features/page-interactions/cloud-functions/types";
import type {
  AnnotationEntity,
  ContentEntity,
  SelectorEntity,
} from "@app/common/features/page-interactions/types";
import type {
  CurrentWindowTabImportOutput,
  SaveContentForCurrentAccount,
  SavedContentEntityWithJob,
} from "../logic/types";
import { normalizeContentEntityForClient } from "./normalize-content-entity";
import type { OperationContext } from "./operation-context";
import { getCurrentWindowTabImportPreview } from "./page-actions";
import { requireCurrentUserId } from "./require-current-user-id";
import { normalizeSaveContentOutputForClient } from "./save-content-output";
import { enqueueFailedSaveRequest, getSaveErrorCode } from "./save-outbox";

export function saveContentEntity(
  ctx: Pick<OperationContext, "deps" | "events">,
  params: SaveContentReceiptInput,
): Promise<SaveContentReceiptOutput>;
export function saveContentEntity(
  ctx: Pick<OperationContext, "deps" | "events">,
  params: SaveContentForCurrentAccount,
): Promise<SavedContentEntityWithJob>;
export function saveContentEntity(
  ctx: Pick<OperationContext, "deps" | "events">,
  entity: ContentEntity,
): Promise<SavedContentEntityWithJob>;
export function saveContentEntity(
  ctx: Pick<OperationContext, "deps" | "events">,
  input: SaveContentReceiptInput | SaveContentForCurrentAccount | ContentEntity,
): Promise<SavedContentEntityWithJob | SaveContentReceiptOutput>;
export async function saveContentEntity(
  ctx: Pick<OperationContext, "deps" | "events">,
  input: SaveContentReceiptInput | SaveContentForCurrentAccount | ContentEntity,
): Promise<SavedContentEntityWithJob | SaveContentReceiptOutput> {
  if (isSaveContentReceiptInput(input)) {
    try {
      return await ctx.deps.services.cloudFunctions.callFunction(
        "save-content-entity",
        input,
      );
    } catch (error) {
      await enqueueFailedSaveRequest(ctx.deps, {
        payload: input,
        source: "direct-save",
        errorCode: getSaveErrorCode(error),
      });
      throw error;
    }
  }

  const { expectedUserId, ...params }: SaveContentForCurrentAccount =
    "data" in input ? input : ({ data: input } satisfies SaveContentInput);
  const isPdfRectangle =
    "type" in params.data &&
    params.data.type === "selector" &&
    params.data.selector_type === "image" &&
    params.data.asset_type === "embedpdf_rectangle_region";
  const owner = isPdfRectangle
    ? await ctx.deps.services.auth.getCurrentUserWithAccessToken()
    : null;
  if (isPdfRectangle && !owner) {
    throw new Error("User is not authenticated");
  }
  const accessToken =
    expectedUserId === undefined
      ? owner?.accessToken
      : requireCurrentAccountAccessToken(
          await ctx.deps.services.auth.getCurrentSession({
            userId: expectedUserId,
          }),
        );
  let result: SaveContentOutput;
  try {
    result = await ctx.deps.services.cloudFunctions.callFunction(
      "save-content-entity",
      params,
      accessToken ? { accessToken } : undefined,
    );
  } catch (error) {
    if (expectedUserId !== undefined) {
      await requireCurrentUserId(ctx.deps, expectedUserId);
    }
    await enqueueFailedSaveRequest(ctx.deps, {
      payload: params,
      userId: expectedUserId ?? owner?.uid,
      source: "direct-save",
      errorCode: getSaveErrorCode(error),
    });
    throw error;
  }
  if (expectedUserId !== undefined) {
    await requireCurrentUserId(ctx.deps, expectedUserId);
  }
  const entity = normalizeSaveContentOutputForClient(result);
  ctx.events.emitDetached({
    type: result.isNew ? "entityCreated" : "entityUpdated",
    entity,
  });
  return entity;
}

function isSaveContentReceiptInput(
  input: SaveContentReceiptInput | SaveContentItemInput | ContentEntity,
): input is SaveContentReceiptInput {
  return "data" in input && input.responseMode === "receipt";
}

export async function saveContentEntityBatch(
  ctx: OperationContext,
  params: SaveContentBatchInput,
): Promise<SaveContentBatchOutput> {
  let result: SaveContentBatchOutput;
  try {
    result = await ctx.deps.services.cloudFunctions.callFunction(
      "save-content-entity",
      params,
    );
  } catch (error) {
    await enqueueFailedSaveRequest(ctx.deps, {
      payload: params,
      source: "batch-save",
      errorCode: getSaveErrorCode(error),
    });
    throw error;
  }

  const normalizedResults: SaveContentBatchOutput["results"] = [];
  for (const [index, item] of result.results.entries()) {
    if (!item.ok) {
      const failedPayload = params.items[index];
      if (failedPayload) {
        await enqueueFailedSaveRequest(ctx.deps, {
          payload: failedPayload,
          source: "batch-save",
          errorCode: item.errorCode,
        });
      }
      normalizedResults.push(item);
      continue;
    }

    if ("queued" in item) {
      normalizedResults.push(item);
      continue;
    }

    const entity = normalizeContentEntityForClient(item.entity);
    ctx.events.emitDetached({
      type: item.isNew ? "entityCreated" : "entityUpdated",
      entity,
    });

    normalizedResults.push({
      ...item,
      entity,
    });
  }

  return {
    ...(result.bulkImport ? { bulkImport: result.bulkImport } : {}),
    results: normalizedResults,
  };
}

export async function saveCurrentWindowTabs(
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
  const preview = await getCurrentWindowTabImportPreview(ctx);
  const supportedTabs = preview.supportedTabs.filter((tab) =>
    requestedTabIds.has(tab.tabId),
  );

  if (supportedTabs.length === 0) {
    return { results: [], acceptedTabIds: [] };
  }

  const items = await Promise.all(
    supportedTabs.map(async (tab): Promise<SaveContentItemInput> => {
      const data =
        await ctx.deps.services.pageInteractions.getPageEntityDataFromTab(
          tab.tabId,
        );
      const url = data.url ?? tab.url;
      const title = data.title ?? tab.title;

      if (tagNames.length > 0) {
        return {
          data: {
            url,
            title,
            ...(data.description != null
              ? { description: data.description }
              : {}),
            ...(data.image_url != null ? { image_url: data.image_url } : {}),
            ...(data.html != null ? { html: data.html } : {}),
          },
          tags: tagNames,
        };
      }

      return {
        data: {
          ...data,
          url,
          title,
        },
      };
    }),
  );

  const result = await saveContentEntityBatch(ctx, { items });
  return {
    ...result,
    acceptedTabIds: supportedTabs.flatMap((tab, index) =>
      result.results[index]?.ok ? [tab.tabId] : [],
    ),
  };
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

export async function saveAnnotationWithRelationships(
  ctx: OperationContext,
  params: {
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
  const userId = (await ctx.deps.services.auth.getCurrentUser())?.uid;
  if (!userId) {
    throw new Error("User ID is required");
  }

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

  try {
    if (shouldUseReceiptMode) {
      return await ctx.deps.services.cloudFunctions.callFunction(
        "save-content-entity",
        {
          ...basePayload,
          responseMode: "receipt",
        },
      );
    }
    const result = await ctx.deps.services.cloudFunctions.callFunction(
      "save-content-entity",
      basePayload,
    );
    return result;
  } catch (error) {
    await enqueueFailedSaveRequest(ctx.deps, {
      payload: basePayload,
      source: "direct-save",
      errorCode: getSaveErrorCode(error),
    });
    throw error;
  }
}

export async function createAnnotation(
  ctx: OperationContext,
  annotation: Omit<AnnotationEntity, "created_at" | "updated_at">,
  targetContentId?: string,
) {
  const userId = (await ctx.deps.services.auth.getCurrentUser())?.uid;

  if (!userId) {
    throw new Error("User ID is required");
  }

  const payload = { data: annotation } satisfies SaveContentInput;
  try {
    await ctx.deps.services.cloudFunctions.callFunction(
      "save-content-entity",
      payload,
    );
  } catch (error) {
    await enqueueFailedSaveRequest(ctx.deps, {
      payload,
      source: "direct-save",
      errorCode: getSaveErrorCode(error),
    });
    throw error;
  }

  return { id: annotation.id };
}

export async function retryFailedUrlInboxEntry(
  ctx: OperationContext,
  params: {
    id: string;
  },
): Promise<ContentEntity> {
  const result = await ctx.deps.services.cloudFunctions.callFunction(
    "save-content-entity",
    {
      action: "retryFailedSaveContentProcessingRequest",
      processingRequestId: params.id,
    },
  );
  const entity = normalizeSaveContentOutputForClient(result);
  ctx.events.emitDetached({
    type: result.isNew ? "entityCreated" : "entityUpdated",
    entity,
  });
  return entity;
}
