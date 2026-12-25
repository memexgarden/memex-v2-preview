import { Effect, Option } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import { resolveCurrentContentEntityWithFallback } from "../utils/current-page-reference";
import {
  getEntityLookupIds,
  getExternalReferenceCounters,
} from "../utils/reference-counters";
import { resolveCurrentContentEntity } from "@/features/core/utils/content-entity-cache";
import type { MemexEditorRef } from "@/features/editor/types";
import {
  ContentEntity,
  PageEntity,
} from "@app/common/features/page-interactions/types";
import { getContentEntityReferenceIds } from "@app/common/features/page-interactions/types";
import { getReferencedContentEntityUrl } from "@app/common/features/core/utils/content/content-entity-utils";
import { normalizeCurrentPageTitle } from "@/features/core/utils/current-page-title";
import { withLocalReferenceDisplayTitleFallback } from "@/features/core/utils/reference-display-title";
import { getRuntimeReferenceIdForEntity } from "./chat-message-helpers";
import type { AIChatReferenceRequest } from "./ai-chat-composer-types";
import type { AIChatOperationContext } from "./ai-chat-operation-context";
import { viewerTaskEffect } from "./chat-stream-lifecycle";
import { getLiveGlobalState } from "./ai-chat-view-source";

export type AIChatReferencesContext = Pick<AIChatOperationContext, "deps">;

export function getCurrentPageContentId(
  ctx: AIChatReferencesContext,
): string | undefined {
  const rawCurrentContentEntity =
    (ctx.deps.globalLogic.state.currentContentEntity as unknown) ??
    (getLiveGlobalState(ctx).currentContentEntity as unknown);

  return (
    resolveCurrentContentEntity(ctx.deps.globalLogic.state)?.id ??
    resolveCurrentContentEntity(getLiveGlobalState(ctx))?.id ??
    (typeof rawCurrentContentEntity === "string"
      ? rawCurrentContentEntity
      : typeof rawCurrentContentEntity === "object" &&
          rawCurrentContentEntity != null &&
          "id" in rawCurrentContentEntity &&
          typeof rawCurrentContentEntity.id === "string"
        ? rawCurrentContentEntity.id
        : undefined)
  );
}

export function getCurrentPageThreadHistoryContentId(
  ctx: AIChatReferencesContext,
): string | undefined {
  const candidateStates = [ctx.deps.globalLogic.state, getLiveGlobalState(ctx)];

  for (const state of candidateStates) {
    const currentContentEntity = resolveCurrentContentEntityWithFallback(state);
    if (currentContentEntity != null) {
      return currentContentEntity.type === "selector"
        ? undefined
        : currentContentEntity.id;
    }
  }

  return getCurrentPageContentId(ctx);
}

function getUsableEntityTitle(
  entity: ContentEntity | undefined,
): string | undefined {
  const title = (
    entity as (ContentEntity & { title?: string | null }) | undefined
  )?.title;
  if (typeof title !== "string") {
    return undefined;
  }
  const trimmedTitle = title.trim();
  return trimmedTitle.length > 0 ? trimmedTitle : undefined;
}

export function ensureCurrentPageReferenceTitleInCache(
  ctx: AIChatReferencesContext,
  contentId: string,
): void {
  // The mobile sidebar view is a Memex page next to the page it works on.
  const externalPage = ctx.deps.globalLogic.getExternalCurrentPage();
  const documentTitle = normalizeCurrentPageTitle(
    externalPage?.title ?? document.title,
  );
  const pageUrl = externalPage?.url ?? window.location.href;
  if (documentTitle.length === 0) {
    return;
  }

  const sharedState = ctx.deps.globalLogic.state;
  const cachedEntity = sharedState.contentEntities[contentId];
  if (getUsableEntityTitle(cachedEntity)) {
    return;
  }

  if (cachedEntity) {
    ctx.deps.globalLogic.addContentEntitiesToCache([
      {
        ...cachedEntity,
        title: documentTitle,
      } as ContentEntity,
    ]);
    return;
  }

  const currentContentEntity =
    resolveCurrentContentEntity(sharedState) ??
    resolveCurrentContentEntity(getLiveGlobalState(ctx));
  if (
    currentContentEntity != null &&
    getEntityLookupIds(currentContentEntity).includes(contentId)
  ) {
    ctx.deps.globalLogic.addContentEntitiesToCache([
      {
        ...currentContentEntity,
        id: contentId,
        title: documentTitle,
      } as ContentEntity,
    ]);
    return;
  }

  ctx.deps.globalLogic.addContentEntitiesToCache([
    {
      id: contentId,
      type: "web",
      title: documentTitle,
      url: pageUrl,
      normalized_url: pageUrl,
      created_at: Date.now(),
      updated_at: Date.now(),
    } satisfies PageEntity,
  ]);
}

export function normalizeRuntimeReferenceId(
  ctx: Pick<AIChatOperationContext, "deps" | "resolveContentEntityByAnyId">,
  referenceId: ContentEntity["id"],
): ContentEntity["id"] {
  const resolved = ctx.resolveContentEntityByAnyId(referenceId);
  return resolved ? getRuntimeReferenceIdForEntity(resolved) : referenceId;
}

export function cacheContentEntities(
  ctx: AIChatReferencesContext,
  entities: ContentEntity[],
): void {
  if (entities.length === 0) {
    return;
  }

  ctx.deps.globalLogic.addContentEntitiesToCache(entities);
  const contentEntities = { ...getLiveGlobalState(ctx).contentEntities };
  for (const entity of entities) {
    for (const lookupId of getEntityLookupIds(entity)) {
      contentEntities[lookupId] = entity;
    }
  }
  ctx.deps.globalLogic.replaceContentEntityCache(contentEntities);
}

function getReferenceCounterForAnyId(
  ctx: Pick<
    AIChatOperationContext,
    "deps" | "getState" | "resolveContentEntityByAnyId"
  >,
  referenceId: ContentEntity["id"],
): number | undefined {
  const runtimeReferenceId = normalizeRuntimeReferenceId(ctx, referenceId);
  const directCounter = ctx.getState().referenceMap[runtimeReferenceId];
  if (typeof directCounter === "number" && Number.isFinite(directCounter)) {
    return directCounter;
  }

  const aliasedCounter = externalReferenceCounters(ctx)[referenceId];
  return typeof aliasedCounter === "number" && Number.isFinite(aliasedCounter)
    ? aliasedCounter
    : undefined;
}

export function ensureReferenceCounterForRenderedContentId(
  ctx: Pick<
    AIChatOperationContext,
    "deps" | "getState" | "resolveContentEntityByAnyId" | "setState"
  >,
  referenceId: ContentEntity["id"],
): number {
  const runtimeReferenceId = normalizeRuntimeReferenceId(ctx, referenceId);
  const existingCounter = ctx.getState().referenceMap[runtimeReferenceId];

  if (typeof existingCounter === "number" && Number.isFinite(existingCounter)) {
    return existingCounter;
  }

  const nextCounter =
    Object.values(ctx.getState().referenceMap).reduce(
      (max, value) => (Number.isFinite(value) ? Math.max(max, value) : max),
      0,
    ) + 1;

  ctx.setState({
    referenceMap: {
      ...ctx.getState().referenceMap,
      [runtimeReferenceId]: nextCounter,
    },
    referenceCounter: Math.max(ctx.getState().referenceCounter, nextCounter),
  });

  return nextCounter;
}

function resolveContentUrl(
  ctx: Pick<AIChatOperationContext, "deps" | "resolveContentEntityByAnyId">,
  contentId: string,
): string | null {
  const entity = ctx.resolveContentEntityByAnyId(contentId);
  if (!entity) {
    return null;
  }

  return (
    getReferencedContentEntityUrl(entity, ctx.deps.services.runtimeConfig, {
      userId: getLiveGlobalState(ctx).user?.id,
      getParentEntity: (id) => ctx.resolveContentEntityByAnyId(id),
      getRelatedContentIds: (id) =>
        getContentEntityReferenceIds(
          getLiveGlobalState(ctx).referencesByContentEntityId[id]
            ?.contentEntityIds,
        ),
    }) ?? null
  );
}

export function resolveReference(
  ctx: Pick<
    AIChatOperationContext,
    "deps" | "getState" | "resolveContentEntityByAnyId"
  >,
  attrs: {
    tagId?: string | null;
    tag_id?: string | null;
    contentId?: string | null;
    content_id?: string | null;
    label?: string | null;
  },
): { label: string; url: string; markdownLabel: string } {
  const tagId = attrs.tagId ?? attrs.tag_id ?? null;
  const contentId = attrs.contentId ?? attrs.content_id ?? null;
  const originalLabel = attrs.label ?? "";
  let label = originalLabel || "";
  let markdownLabel = label;
  const bracketedCounterMatch = label.match(/^\[(\d+)\]$/);
  if (bracketedCounterMatch != null) {
    markdownLabel = bracketedCounterMatch[1];
  }
  let url = "";

  if (tagId) {
    label = `#${
      ctx.deps.globalLogic.plugins.tags.state.tagEntities[tagId]?.name || tagId
    }`;
    markdownLabel = label;
  } else {
    if (contentId) {
      const refCounter = getReferenceCounterForAnyId(ctx, contentId);
      if (refCounter != null) {
        label = `[${refCounter}]`;
        markdownLabel = String(refCounter);
        url = resolveContentUrl(ctx, contentId) || "";
      } else if (bracketedCounterMatch != null) {
        url = resolveContentUrl(ctx, contentId) || "";
      }
    }
  }
  return { label, url, markdownLabel };
}

export function insertReference(
  ctx: Pick<
    AIChatOperationContext,
    "deps" | "fields" | "getSignal" | "waitForInitialization"
  >,
  params: Omit<AIChatReferenceRequest, "id">,
): Promise<void> {
  return runBoundaryEffect(insertReferenceEffect(ctx, params));
}

function insertReferenceEffect(
  ctx: Pick<
    AIChatOperationContext,
    "deps" | "fields" | "getSignal" | "waitForInitialization"
  >,
  params: Omit<AIChatReferenceRequest, "id">,
): Effect.Effect<void, unknown> {
  return Effect.gen(function* () {
    const signal = ctx.getSignal();
    yield* Effect.tryPromise({
      try: () => ctx.waitForInitialization(),
      catch: (error) => error,
    });
    if (signal.aborted) return;

    if (params.contentEntity) {
      cacheContentEntities(ctx, [
        withLocalReferenceDisplayTitleFallback(params.contentEntity),
      ]);
    }

    const readyEditor = yield* waitForEditorReady(ctx, params.editorId, signal);
    if (signal.aborted || Option.isNone(readyEditor)) return;
    const editor = readyEditor.value;
    if (!editor) {
      return yield* Effect.fail(
        new Error(
          `AI chat editor ${params.editorId} was not ready for reference insertion`,
        ),
      );
    }

    ctx.deps.globalLogic.setActiveEditorId(params.editorId);
    yield* Effect.tryPromise({
      try: async () =>
        editor.addMention({
          contentId: params.contentEntityId,
          searchChunkContext: params.searchChunkContext,
        }),
      catch: (error) => error,
    });
    editor.focusWithoutHostScroll(true);
  });
}

export function externalReferenceCounters(
  ctx: Pick<AIChatOperationContext, "deps" | "getState">,
): Record<string, number> {
  return getExternalReferenceCounters({
    referenceMap: ctx.getState().referenceMap,
    contentEntities: getLiveGlobalState(ctx).contentEntities,
  });
}

/** Gives none when the signal aborts during the wait. */
export function waitForEditorReady(
  ctx: Pick<AIChatOperationContext, "deps">,
  editorId: string,
  signal: AbortSignal,
): Effect.Effect<Option.Option<MemexEditorRef | null>, unknown> {
  return viewerTaskEffect(
    signal,
    Effect.tryPromise({
      try: () =>
        ctx.deps.globalLogic.waitForEditor(editorId, { requireReady: true }),
      catch: (error) => error,
    }),
  );
}
