import {
  buildViewerSidebarOpenEvent,
  getViewerSidebarRequestKey,
} from "../utils/viewer-sidebar-adapter";
import {
  getCanonicalViewerContentEntityId,
  isUnsavedYoutubeViewerEntity,
} from "./page-document-helpers";
import type {
  ContentViewerPageInputs,
  ContentViewerPageLogicState,
  ViewerNotesSource,
} from "./page-model";

/**
 * The event that opens the sidebar that the route asks for, and a key for the
 * document and source. Null while there is nothing to open.
 */
export function getInitialViewerSidebarOpening({
  inputs,
  notesSource,
  state,
}: {
  inputs: Pick<ContentViewerPageInputs, "initialSidebarRequest" | "toolMode">;
  notesSource: ViewerNotesSource;
  state: Pick<ContentViewerPageLogicState, "loadState" | "resolution">;
}): {
  event: ReturnType<typeof buildViewerSidebarOpenEvent>;
  key: string;
} | null {
  const { initialSidebarRequest } = inputs;
  const entity = state.resolution?.resolvedDocument.entity;
  const isWaitingForSummaryYoutubeHydration =
    inputs.toolMode === "summary" && isUnsavedYoutubeViewerEntity(entity);
  if (
    state.loadState !== "success" ||
    initialSidebarRequest == null ||
    entity == null ||
    isWaitingForSummaryYoutubeHydration
  ) {
    return null;
  }

  const contentEntityId = getCanonicalViewerContentEntityId(entity);
  return {
    event: buildViewerSidebarOpenEvent({
      request: initialSidebarRequest,
      contentEntityId,
      sourceContext: notesSource.context,
    }),
    key: getViewerSidebarRequestKey({
      request: initialSidebarRequest,
      contentEntityId,
      sourceContextKey: notesSource.key,
    }),
  };
}
