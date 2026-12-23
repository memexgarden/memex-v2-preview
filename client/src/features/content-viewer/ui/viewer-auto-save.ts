import { Effect } from "effect";
import { runTask } from "@app/common/features/core/logic/logic-task";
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
    >;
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
  inputs,
  requestKeys,
  resolution,
  startRequest,
}: {
  deps: ViewerAutoSaveDeps;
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
  requestKeys.add(requestKey);

  const signal = startRequest();
  const saving =
    entity.type === "pdf"
      ? saveCurrentPdf(deps)
      : saveViewerEntity({ deps, entity, inputs, signal, sourceUrl });
  void saving.catch((error) => {
    // The save is a write of the user, so its failure is logged also after the
    // page closes, and the document can be saved again.
    deps
      .getContext()
      .services.logger.error("Error auto-saving viewer entity", { error });
    requestKeys.delete(requestKey);
  });
}

async function saveCurrentPdf(deps: ViewerAutoSaveDeps): Promise<void> {
  await deps.getContext().globalLogic.saveCurrentPage?.();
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

async function saveViewerEntity({
  deps,
  entity,
  inputs,
  signal,
  sourceUrl,
}: {
  deps: ViewerAutoSaveDeps;
  entity: Parameters<typeof buildViewerSaveData>[0]["entity"];
  inputs: ViewerAutoSaveInputs;
  signal: AbortSignal;
  sourceUrl: string;
}): Promise<void> {
  const savedEntity = await deps
    .getContext()
    .bgModules.pageInteractions.saveContentEntity({
      data: buildViewerSaveData({ entity, sourceUrl }),
    });
  if (signal.aborted) {
    return;
  }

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
      unsavedEntityId: entity.id,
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
