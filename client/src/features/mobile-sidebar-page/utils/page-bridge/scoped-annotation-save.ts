import { Effect } from "effect";
import { cacheRead } from "@/features/core/utils/cache-read";
import type { BackgroundModuleRemoteInterfaces } from "@/features/core/live/background-worker/types";
import type { OptionsContextType } from "@/features/core/live/options-script/types";
import { extractMemexReferenceIdsFromJSONContent } from "@app/common/features/core/utils/content/reference-content-ids";
import { waitForStoredNote } from "@/features/core/utils/stored-note-wait";
import type {
  SaveContentOutput,
  SaveContentUnsavedReference,
} from "@app/common/features/page-interactions/handlers/types";
import type {
  AnnotationEntity,
  ContentEntity,
} from "@app/common/features/page-interactions/types";
import { normalizeUrl } from "@app/common/features/core/utils/url-utils/normalize";
import {
  canCreateWithId,
  getAuthorizedSelectorIds,
  getOwnAnnotationIds,
  getPageEntityIds,
  getPageIdentity,
  isAuthorizedNewImageLink,
  isSelectorIdOfPage,
  reserveCreationId,
} from "./page-scope";
import {
  boundedHtml,
  hasAliasFields,
  isSameImageLink,
  MAX_LIST_LENGTH,
  PAGE_DATA_IDENTITY_FIELDS,
  reject,
  requireObject,
  requireString,
  requireStringList,
  SELECTOR_NON_METADATA_FIELDS,
  withoutFields,
} from "./scoped-module-sanitizers";
import type { PageAccount } from "./scoped-page-write";
import { ENTITY_ALIAS_FIELDS } from "./state-sync";
import type {
  ResolvedMobileSidebarPageScope,
  PageHelperScopeAccess,
} from "../../types";

type GlobalLogic = OptionsContextType["globalLogic"];
type OnboardingTracker = Pick<
  BackgroundModuleRemoteInterfaces["onboarding"],
  "trackAnnotationSave"
>;

/**
 * Images the page's highlights loaded from the backend show (video
 * screenshots): a note may refer to them, never write them. Their links can
 * be trusted: every bridge path that writes or caches a highlight's image
 * link allows only a stored link or an image of this document
 * (`isAuthorizedNewImageLink`), so a link persisted through the bridge was
 * authorized when it was written.
 */
function getPageImageIds(
  state: GlobalLogic["state"],
  scope: ResolvedMobileSidebarPageScope,
): Set<string> {
  const ids = new Set<string>();
  for (const selectorId of scope.loadedSelectorIds) {
    const imageId = (
      state.contentEntities[selectorId] as { image_id?: unknown } | undefined
    )?.image_id;
    if (typeof imageId === "string") {
      ids.add(imageId);
    }
  }
  return ids;
}

/** Onboarding progress of highlights saved through the bridge. */
function trackNewSelectors(
  deps: {
    onboarding: OnboardingTracker;
    reportError(error: unknown, context: string): void;
  },
  selectors: Array<Record<string, unknown> & { id: string }>,
  targetContentId: string,
): Effect.Effect<void> {
  if (selectors.length === 0) {
    return Effect.void;
  }
  return cacheRead(() =>
    deps.onboarding.trackAnnotationSave({
      newSelectors: selectors.map((selector) => ({
        id: selector.id,
        metadata: withoutFields(selector, SELECTOR_NON_METADATA_FIELDS),
        targetContentId,
      })),
    }),
  ).pipe(
    Effect.catch((error) =>
      Effect.sync(() =>
        deps.reportError(error, "mobile-sidebar:track-annotation-save"),
      ),
    ),
    Effect.asVoid,
  );
}

type SaveDeps = {
  globalLogic: Pick<GlobalLogic, "state">;
  pageInteractions: Pick<
    BackgroundModuleRemoteInterfaces["pageInteractions"],
    "getContentProcessingJobStatus" | "saveAnnotationWithRelationships"
  >;
  onboarding: OnboardingTracker;
  scopeAccess: PageHelperScopeAccess;
  account: PageAccount;
  requireCredits(): void;
  answer<T>(scope: ResolvedMobileSidebarPageScope, value: T): T;
  reportError(error: unknown, context: string): void;
};

/**
 * Saves a note of the page, new or changed, with its new highlights. The
 * note, its references and its images must belong to the page's scope; the
 * page's own entity gets its URL and external id from here.
 */
export function saveScopedAnnotationEffect(deps: SaveDeps, params: unknown) {
  return Effect.gen(function* () {
    const scope = yield* cacheRead(() => deps.scopeAccess.requireScope());
    const note = yield* Effect.try({
      try: () => readAnnotationSave(deps, scope, params),
      catch: (error) => error,
    });
    // A new highlight's id must be the one this page's external id gives.
    for (const selector of note.newSelectors) {
      const isOfPage = yield* isSelectorIdOfPage(selector, note.pageExternalId);
      yield* Effect.try({
        try: () => isOfPage || reject("a highlight of another page"),
        catch: (error) => error,
      });
    }
    const save = yield* Effect.try({
      try: () => prepareAnnotationSave(deps, scope, note),
      catch: (error) => error,
    });
    const result = yield* save;
    const isReceipt = !!result && "processingRequestId" in result;
    if (isReceipt)
      yield* waitForStoredNote(
        deps.pageInteractions,
        result.processingRequestId,
      );
    recordStoredAnnotation(scope, note);
    // The progress is of the account that made the note.
    if (deps.account.isCurrent()) {
      yield* Effect.forkDetach(
        trackNewSelectors(deps, note.newSelectors, scope.pageId),
        { startImmediately: true },
      );
    }
    return yield* Effect.try({
      try: () =>
        finishAnnotationSave(
          deps,
          scope,
          note,
          // The page cannot read the job, so it gets no receipt.
          isReceipt ? undefined : result,
        ),
      catch: (error) => error,
    });
  });
}

type AnnotationSave = ReturnType<typeof readAnnotationSave>;

/** Reads the request and checks what it says without a wait. */
function readAnnotationSave(
  { globalLogic }: SaveDeps,
  scope: ResolvedMobileSidebarPageScope,
  params: unknown,
) {
  const request = requireObject(params, "params");
  const state = globalLogic.state;
  const pageIds = getPageEntityIds(state, scope);
  const selectorIds = getAuthorizedSelectorIds(scope);
  const ownAnnotationIds = getOwnAnnotationIds(scope);
  const annotationId = requireString(request.annotationId, "annotationId");
  const isUpdate = request.isUpdate === true;
  if (isUpdate) {
    if (!ownAnnotationIds.has(annotationId)) {
      reject("this note");
    }
  } else if (!canCreateWithId(scope, annotationId, "annotation")) {
    // A new note needs an id this view handed out for this page.
    reject("a note id this page was not given");
  }

  const metadata = requireObject(
    request.annotationMetadata,
    "annotationMetadata",
  );
  const annotationMetadata: Record<string, unknown> = {
    content: metadata.content,
    ...(metadata.private === true ? { private: true } : {}),
  };

  const pageEntity = state.contentEntities[scope.pageId];
  const pageExternalId =
    pageEntity?.external_id ??
    getPageIdentity(scope.pageUrl)?.externalId ??
    reject("this page");
  const newSelectors: Array<Record<string, unknown> & { id: string }> = [];
  let includesPage = false;
  const unsavedReferences: SaveContentUnsavedReference[] = (
    Array.isArray(request.unsavedReferences)
      ? request.unsavedReferences.slice(0, MAX_LIST_LENGTH + 1)
      : []
  ).map((value: unknown) => {
    const reference = requireObject(value, "unsavedReference");
    const entity = requireObject(reference.entity, "reference entity");
    const clientReferenceId = requireString(
      reference.clientReferenceId,
      "clientReferenceId",
    );
    if (
      reference.pdfSource != null ||
      reference.pdfSourceStorage != null ||
      hasAliasFields(entity)
    ) {
      reject("this reference");
    }
    if (entity.type === "selector") {
      const existing = state.contentEntities[clientReferenceId];
      if (
        entity.id !== clientReferenceId ||
        typeof entity.target_id !== "string" ||
        !pageIds.has(entity.target_id) ||
        (existing != null &&
          (existing.type !== "selector" ||
            (existing as { target_id?: string }).target_id !==
              entity.target_id))
      ) {
        reject("this highlight");
      }
      // A highlight loaded from the backend keeps its stored image;
      // any other may show only an image this page uploads in this
      // document, cached or not.
      if (
        scope.loadedSelectorIds.has(clientReferenceId)
          ? existing == null || !isSameImageLink(entity, existing)
          : !isAuthorizedNewImageLink(scope, entity.image_id)
      ) {
        reject("the image of this highlight");
      }
      const selector = {
        ...withoutFields(entity, ["user_id", "tag_ids"]),
        id: clientReferenceId,
        external_id: pageExternalId,
      };
      if (!selectorIds.has(clientReferenceId)) {
        newSelectors.push(selector);
      }
      return {
        clientReferenceId,
        entity: selector as SaveContentUnsavedReference["entity"],
        ...(reference.relationship_type === "selector" ||
        reference.relationship_type === "reference"
          ? { relationship_type: reference.relationship_type }
          : {}),
      };
    }
    const pageType = pageEntity?.type;
    if (
      !pageIds.has(clientReferenceId) ||
      (entity.id != null &&
        (typeof entity.id !== "string" || !pageIds.has(entity.id))) ||
      (entity.type !== "web" &&
        entity.type !== "substack" &&
        entity.type !== pageType)
    ) {
      reject("this reference");
    }
    includesPage = true;
    const html = boundedHtml(entity.html);
    const pageFields = withoutFields(entity, [
      ...PAGE_DATA_IDENTITY_FIELDS,
      "html",
    ]);
    return {
      clientReferenceId,
      entity: {
        ...pageFields,
        id: clientReferenceId,
        type: entity.type,
        url: scope.pageUrl,
        normalized_url: normalizeUrl(scope.pageUrl),
        external_id: pageExternalId,
        ...(html ? { html } : {}),
      } as SaveContentUnsavedReference["entity"],
      ...(html ? { skipFetchHydration: true } : {}),
    };
  });
  if (unsavedReferences.length > MAX_LIST_LENGTH) {
    reject("too many references");
  }
  return {
    annotationId,
    annotationMetadata,
    includesPage,
    isUpdate,
    newSelectorIds: new Set(newSelectors.map(({ id }) => id)),
    newSelectors,
    pageEntity,
    pageExternalId,
    pageIds,
    relatedContentIds: request.relatedContentIds,
    selectorIds,
    unsavedReferences,
  };
}

/** The last checks, directly before the returned Effect sends the save. */
function prepareAnnotationSave(
  {
    account,
    globalLogic,
    pageInteractions,
    requireCredits,
    scopeAccess,
  }: SaveDeps,
  scope: ResolvedMobileSidebarPageScope,
  {
    annotationId,
    annotationMetadata,
    includesPage,
    isUpdate,
    newSelectorIds,
    pageEntity,
    pageIds,
    selectorIds,
    unsavedReferences,
    ...note
  }: AnnotationSave,
) {
  account.require();
  const state = globalLogic.state;
  const isPageItem = (id: string) =>
    pageIds.has(id) || selectorIds.has(id) || newSelectorIds.has(id);
  const relatedContentIds = requireStringList(
    note.relatedContentIds ?? [],
    "relatedContentIds",
  );
  if (!relatedContentIds.every(isPageItem)) {
    reject("a related item of another page");
  }
  // The server also links every item the note's content refers to.
  if (
    !extractMemexReferenceIdsFromJSONContent(annotationMetadata.content).every(
      (id) =>
        isPageItem(id) ||
        scope.uploadedImageIds.has(id) ||
        getPageImageIds(state, scope).has(id),
    )
  ) {
    reject("a reference to an item of another page");
  }

  if (includesPage || pageEntity?.unsaved === true) {
    requireCredits();
  }
  if (!scopeAccess.isCurrentScope(scope)) {
    reject("the page changed");
  }
  if (!isUpdate) {
    reserveCreationId(scope, annotationId, "annotation");
  }

  const publicToken = state.publicTokenByContentEntityId[scope.pageId];
  const existingAnnotation = state.contentEntities[annotationId] as
    AnnotationEntity | undefined;
  return cacheRead(() =>
    pageInteractions.saveAnnotationWithRelationships({
      expectedUserId: account.expectedUserId,
      annotationId,
      annotationMetadata,
      unsavedReferences,
      relatedContentIds,
      // Tags stay as they are: the page cannot set any.
      tag_ids: isUpdate ? (existingAnnotation?.tag_ids ?? []) : [],
      isUpdate,
      ...(publicToken ? { publicToken } : {}),
    }),
  );
}

/** The server has stored the note, so it is the page's own from here. */
function recordStoredAnnotation(
  scope: ResolvedMobileSidebarPageScope,
  { annotationId, newSelectorIds }: AnnotationSave,
): void {
  scope.pendingCreationIds.delete(annotationId);
  scope.createdAnnotationIds.add(annotationId);
  for (const selectorId of newSelectorIds) {
    scope.createdSelectorIds.add(selectorId);
  }
}

function finishAnnotationSave(
  { answer, scopeAccess }: SaveDeps,
  scope: ResolvedMobileSidebarPageScope,
  {
    annotationId,
    newSelectorIds,
    pageEntity,
    pageExternalId,
    pageIds,
    selectorIds,
  }: AnnotationSave,
  result: SaveContentOutput | void,
) {
  scopeAccess.onPageSaveSettled(scope);
  if (!result) return answer(scope, undefined);
  const isOwnItem = (entity: ContentEntity) =>
    entity.id === annotationId ||
    newSelectorIds.has(entity.id) ||
    selectorIds.has(entity.id) ||
    pageIds.has(entity.id) ||
    (entity.type === pageEntity?.type &&
      (entity as { external_id?: string }).external_id === pageExternalId);
  const limit = (entity: ContentEntity) =>
    withoutFields(entity as unknown as Record<string, unknown>, [
      "html",
      "full_text",
      "transcript",
      "tag_ids",
      ...ENTITY_ALIAS_FIELDS,
    ]) as unknown as ContentEntity;
  return answer(scope, {
    entity: isOwnItem(result.entity) ? limit(result.entity) : null,
    entities: result.entities.filter(isOwnItem).map(limit),
    isNew: result.isNew,
    ...(result.jobId ? { jobId: result.jobId } : {}),
  });
}
