import type { ExtUIContextType } from "@/features/core/live/ui/types";
import type {
  NotesListViewLogicProps,
  NotesListViewLogicState,
} from "../utils/notes-list-view-state";

/**
 * What the named entity load of the notes list receives from
 * `NotesListViewLogic`. `load` holds the request counter and the content
 * that loads now; the Logic owns it and the state.
 */
export interface NotesNamedEntitiesLoadCore {
  readonly bgModules: Pick<ExtUIContextType["bgModules"], "errorHandling">;
  readonly load: { requestId: number; loadingContentId: string | null };
  getSignal: () => AbortSignal;
  getState: () => NotesListViewLogicState;
  setState: (updates: Partial<NotesListViewLogicState>) => void;
  getInputs: () => NotesListViewLogicProps;
}

export interface LoadNamedEntityAssociationsParams {
  search: NotesListViewLogicProps["namedEntityAssociationsSearch"];
  resolvedContentEntity: NonNullable<
    NotesListViewLogicProps["resolvedContentEntity"]
  >;
  resolvedContentEntityId: string;
  isCanceled: () => boolean;
}

/** Loads and keeps the named entities of one content entity. */
export async function loadNotesNamedEntities(
  core: Omit<NotesNamedEntitiesLoadCore, "getInputs">,
  params: LoadNamedEntityAssociationsParams,
): Promise<void> {
  const signal = core.getSignal();
  core.load.loadingContentId = params.resolvedContentEntityId;
  core.setState({
    namedEntityAssociationsLoadState: "running",
    namedEntityAssociationsLoadError: null,
  });
  try {
    const relatedContent =
      await params.search.enrichSearchResultsRelatedContent({
        results: [params.resolvedContentEntity],
        includeNamedEntities: true,
      });
    if (params.isCanceled()) {
      return;
    }

    core.setState({
      loadedNamedEntityAssociationsByContentId: {
        ...core.getState().loadedNamedEntityAssociationsByContentId,
        [params.resolvedContentEntityId]:
          relatedContent.namedEntitiesByResultId?.[
            params.resolvedContentEntityId
          ] ?? [],
      },
    });
    core.setState({ namedEntityAssociationsLoadState: "success" });
  } catch (error) {
    if (signal.aborted) return;
    core.bgModules.errorHandling.events.emitDetached({
      type: "captureError",
      error,
      options: {
        context: "Notes entities tab failed to load named entities",
        errorClass: "red",
      },
    });
    if (params.isCanceled()) {
      return;
    }
    core.setState({
      namedEntityAssociationsLoadState: "error",
      namedEntityAssociationsLoadError:
        "Could not load the entities. Open the tab again to retry.",
    });
  } finally {
    if (core.load.loadingContentId === params.resolvedContentEntityId) {
      core.load.loadingContentId = null;
    }
  }
}

/**
 * Loads the named entities of the shown content once the Entities tab is
 * open and the parent passes none.
 */
export function loadNotesNamedEntitiesForInputs(
  core: NotesNamedEntitiesLoadCore,
): void {
  const inputs = core.getInputs();
  const state = core.getState();
  const resolvedContentEntity = inputs.resolvedContentEntity;
  if (
    state.selectedSidebarSection !== "namedEntities" ||
    !inputs.canUseNamedEntityIndexing ||
    inputs.providedNamedEntityAssociations != null ||
    resolvedContentEntity == null ||
    inputs.hasAuthSession !== true ||
    state.loadedNamedEntityAssociationsByContentId[
      inputs.resolvedContentEntityId
    ] != null ||
    core.load.loadingContentId === inputs.resolvedContentEntityId
  ) {
    return;
  }
  const requestId = ++core.load.requestId;
  void loadNotesNamedEntities(core, {
    search: inputs.namedEntityAssociationsSearch,
    resolvedContentEntity,
    resolvedContentEntityId: inputs.resolvedContentEntityId,
    isCanceled: () =>
      core.getSignal().aborted || requestId !== core.load.requestId,
  });
}
