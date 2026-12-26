import { Cause, Effect } from "effect";
import { runTask } from "@app/common/features/core/logic/logic-task";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import type { OptionsContextType } from "@/features/core/live/options-script/types";
import {
  buildViewerSaveData,
  getCanonicalViewerContentEntityId,
  isUnsavedViewerEntity,
} from "./page-document-helpers";
import type {
  ContentViewerPageInputs,
  StateUpdater,
  ViewerResolution,
} from "./page-model";
import { replaceSavedViewerEntity } from "./viewer-resolution-updates";

type ViewerAutoSaveInputs = Pick<
  ContentViewerPageInputs,
  | "contentId"
  | "isRouteUrlImportManaged"
  | "onSavedContentEntityId"
  | "searchParams"
  | "setSearchParams"
  | "shouldDeferViewerAutoSaveToTranscriptReader"
  | "url"
  | "viewerPublicToken"
>;

type ViewerAutoSaveDeps = {
  getContext: () => {
    bgModules: {
      pageInteractions: Pick<
        OptionsContextType["bgModules"]["pageInteractions"],
        "saveContentEntity"
      >;
    };
    events: Pick<OptionsContextType["events"], "emitDetached">;
    globalLogic: Pick<
      OptionsContextType["globalLogic"],
      | "activateViewerContent"
      | "addContentEntitiesToCache"
      | "loadNotesForContentId"
      | "saveCurrentPage"
    > & {
      state: Pick<OptionsContextType["globalLogic"]["state"], "user">;
    };
    services: Pick<OptionsContextType["services"], "logger">;
  };
  /** Aborts when the page closes. */
  pageSignal: AbortSignal;
  rememberLoadedDocument: (document: {
    entityId: string;
    sourceUrl: string;
  }) => void;
  setResolution: (update: StateUpdater<ViewerResolution | null>) => void;
};

/**
 * Saves the shown document once when it is not saved yet. `requestKeys` holds
 * the documents that were sent; a failed save removes its key.
 */
export function autoSaveViewerDocument({
  deps,
  documentUserId,
  inputs,
  requestKeys,
  resolution,
  startRequest,
}: {
  deps: ViewerAutoSaveDeps;
  /** The account that opened the document. */
  documentUserId: string | undefined;
  inputs: ViewerAutoSaveInputs;
  requestKeys: Set<string>;
  resolution: ViewerResolution | null;
  /** Gives a signal that aborts when another document replaces this one. */
  startRequest: () => AbortSignal;
}): void {
  if (
    inputs.viewerPublicToken ||
    inputs.isRouteUrlImportManaged ||
    inputs.shouldDeferViewerAutoSaveToTranscriptReader ||
    resolution == null
  ) {
    return;
  }

  const { entity } = resolution.resolvedDocument;
  if (!isUnsavedViewerEntity(entity)) {
    return;
  }

  const sourceUrl = resolution.resolvedDocument.sourceUrl.trim();
  if (!sourceUrl) {
    return;
  }

  const requestKey = `${entity.type}:${entity.id}:${sourceUrl}`;
  if (requestKeys.has(requestKey)) {
    return;
  }

  const userId = documentUserId ?? deps.getContext().globalLogic.state.user?.id;
  // The user can still load when the save starts.
  const isSameAccount = () =>
    userId === undefined ||
    deps.getContext().globalLogic.state.user?.id === userId;
  if (!isSameAccount()) {
    return;
  }
  requestKeys.add(requestKey);

  const signal = startRequest();
  const save =
    entity.type === "pdf"
      ? saveCurrentPdf(deps)
      : saveViewerEntity({
          deps,
          entity,
          inputs,
          isSameAccount,
          signal,
          sourceUrl,
          userId,
        });
  // The user opened this document, so its save also finishes after the page closes.
  void runBoundaryEffect(
    save.pipe(
      Effect.catchCause((cause) =>
        Effect.sync(() => {
          deps
            .getContext()
            .services.logger.error("Error auto-saving viewer entity", {
              error: Cause.squash(cause),
            });
          requestKeys.delete(requestKey);
        }),
      ),
      Effect.ensuring(
        Effect.sync(() => {
          // The next account can save the same document.
          if (!isSameAccount()) requestKeys.delete(requestKey);
        }),
      ),
      Effect.uninterruptible,
    ),
  );
}

function saveCurrentPdf(
  deps: ViewerAutoSaveDeps,
): Effect.Effect<void, unknown> {
  return Effect.tryPromise({
    try: async () => deps.getContext().globalLogic.saveCurrentPage?.(),
    catch: (error) => error,
  });
}

/** Loads the notes of a saved document. `signal` aborts when the page closes. */
function loadSavedEntityNotes({
  deps,
  contentEntityId,
  documentSignal,
  signal,
}: {
  deps: ViewerAutoSaveDeps;
  contentEntityId: string;
  /** Also aborts when the saved document replaces the unsaved one. */
  documentSignal: AbortSignal;
  signal: AbortSignal;
}): Effect.Effect<void, unknown> {
  return Effect.tryPromise({
    try: () =>
      deps.getContext().globalLogic.loadNotesForContentId(contentEntityId),
    catch: (error) => error,
  }).pipe(
    Effect.flatMap(() =>
      Effect.try({
        try: () => {
          if (signal.aborted || documentSignal.aborted) return;
          deps.getContext().events.emitDetached({ type: "rerenderHighlights" });
        },
        catch: (error) => error,
      }),
    ),
    Effect.tapError((error) =>
      Effect.sync(() => {
        if (signal.aborted) return;
        deps
          .getContext()
          .services.logger.error("Error loading viewer notes", { error });
      }),
    ),
  );
}

function saveViewerEntity({
  deps,
  entity,
  inputs,
  isSameAccount,
  signal,
  sourceUrl,
  userId,
}: {
  deps: ViewerAutoSaveDeps;
  entity: Parameters<typeof buildViewerSaveData>[0]["entity"];
  inputs: ViewerAutoSaveInputs;
  isSameAccount: () => boolean;
  signal: AbortSignal;
  sourceUrl: string;
  /** The account that opened the document. */
  userId: string | undefined;
}): Effect.Effect<void, unknown> {
  return Effect.tryPromise({
    try: () =>
      deps.getContext().bgModules.pageInteractions.saveContentEntity({
        data: buildViewerSaveData({ entity, sourceUrl }),
        ...(userId !== undefined && { expectedUserId: userId }),
      }),
    catch: (error) => error,
  }).pipe(
    Effect.flatMap((savedEntity) =>
      Effect.try({
        try: () => {
          if (signal.aborted || !isSameAccount()) return;
          showSavedEntity({
            deps,
            inputs,
            savedEntity,
            signal,
            sourceUrl,
            unsavedEntityId: entity.id,
          });
        },
        catch: (error) => error,
      }),
    ),
  );
}

function showSavedEntity({
  deps,
  inputs,
  savedEntity,
  signal,
  sourceUrl,
  unsavedEntityId,
}: {
  deps: ViewerAutoSaveDeps;
  inputs: ViewerAutoSaveInputs;
  savedEntity: ContentEntity;
  signal: AbortSignal;
  sourceUrl: string;
  unsavedEntityId: string;
}): void {
  const { globalLogic } = deps.getContext();
  globalLogic.addContentEntitiesToCache([savedEntity]);
  const currentContentEntityId = getCanonicalViewerContentEntityId(savedEntity);
  globalLogic.activateViewerContent(currentContentEntityId, {
    readyForStorageOps: true,
  });
  void runTask({
    name: "loadSavedEntityNotes",
    signal: deps.pageSignal,
    deps: deps.getContext(),
    task: () =>
      loadSavedEntityNotes({
        deps,
        contentEntityId: currentContentEntityId,
        documentSignal: signal,
        signal: deps.pageSignal,
      }),
  });

  deps.rememberLoadedDocument({ entityId: savedEntity.id, sourceUrl });
  deps.setResolution((currentResolution) =>
    replaceSavedViewerEntity({
      resolution: currentResolution,
      savedEntity,
      sourceUrl,
      unsavedEntityId,
    }),
  );

  if (inputs.contentId == null && inputs.url != null) {
    if (inputs.onSavedContentEntityId) {
      inputs.onSavedContentEntityId(savedEntity.id);
      return;
    }

    const nextParams = new URLSearchParams(inputs.searchParams);
    nextParams.set("contentId", savedEntity.id);
    nextParams.delete("url");
    inputs.setSearchParams(nextParams, { replace: true });
  }
}
