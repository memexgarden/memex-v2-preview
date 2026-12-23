import type {
  NotesListViewLogicProps,
  NotesListViewLogicState,
} from "../utils/notes-list-view-state";

/**
 * What the notes render model reveal receives from `NotesListViewLogic`.
 * `reveal` holds the notes that show now and the models that showed once;
 * the Logic owns it and the state.
 */
export interface NotesRenderModelRevealCore {
  readonly reveal: {
    /** The selection whose notes show now, whatever their load state. */
    shownNotesRenderKey: string | null;
    revealedNotesRenderModelKeys: Set<string>;
  };
  getState: () => NotesListViewLogicState;
  setState: (updates: Partial<NotesListViewLogicState>) => void;
  getInputs: () => Pick<NotesListViewLogicProps, "browserWindow">;
}

export interface NotesRenderModelKeys {
  notesRenderModelKey: string;
  notesRenderKey: string;
}

function showNotesRenderModel(
  core: Pick<NotesRenderModelRevealCore, "reveal" | "setState">,
  params: NotesRenderModelKeys,
): void {
  core.reveal.shownNotesRenderKey = params.notesRenderKey;
  core.setState({ notesRenderModelReadyKey: params.notesRenderModelKey });
}

/**
 * Shows the notes render model at once when its notes already show or it
 * showed before, and else after the next frame. Returns the cancel.
 */
export function syncNotesRenderModelReveal(
  core: NotesRenderModelRevealCore,
  params: NotesRenderModelKeys,
): () => void {
  const { notesRenderModelKey, notesRenderKey } = params;
  // Notes that already show stay when only their load state changes, so
  // the list does not fall back to its loading state.
  const showsSameNotes =
    core.getState().notesRenderModelReadyKey != null &&
    core.reveal.shownNotesRenderKey === notesRenderKey;
  if (
    showsSameNotes ||
    core.reveal.revealedNotesRenderModelKeys.has(notesRenderModelKey)
  ) {
    showNotesRenderModel(core, params);
    return () => undefined;
  }

  core.reveal.shownNotesRenderKey = null;
  core.setState({ notesRenderModelReadyKey: null });
  const browserWindow = core.getInputs().browserWindow;
  if (!browserWindow) {
    return () => undefined;
  }
  if (typeof browserWindow.requestAnimationFrame === "function") {
    const frameId = browserWindow.requestAnimationFrame(() => {
      showNotesRenderModel(core, params);
    });
    return () => browserWindow.cancelAnimationFrame(frameId);
  }
  const timeoutId = browserWindow.setTimeout(() => {
    showNotesRenderModel(core, params);
  }, 0);
  return () => browserWindow.clearTimeout(timeoutId);
}

export interface NotesRenderModelRevealParams {
  isNotesRenderModelReady: boolean;
  notesRenderModelKey: string;
  notesLoadState: string | undefined;
  selectedNotesSourceLoadIntentKey: string;
}

/** Remembers a ready model whose notes finished loading as revealed. */
export function markNotesRenderModelRevealedIn(
  core: Pick<NotesRenderModelRevealCore, "reveal" | "getState" | "setState">,
  params: NotesRenderModelRevealParams,
): void {
  if (
    !params.isNotesRenderModelReady ||
    (params.notesLoadState !== "success" && params.notesLoadState !== "error")
  ) {
    return;
  }
  if (
    core.getState().lastRevealedNotesSourceLoadIntentKey !==
    params.selectedNotesSourceLoadIntentKey
  ) {
    core.setState({
      lastRevealedNotesSourceLoadIntentKey:
        params.selectedNotesSourceLoadIntentKey,
    });
  }
  core.reveal.revealedNotesRenderModelKeys.add(params.notesRenderModelKey);
}
