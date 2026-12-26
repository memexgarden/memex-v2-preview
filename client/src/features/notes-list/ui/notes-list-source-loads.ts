import { cacheRead, waitForAbort } from "@/features/core/utils/cache-read";
import { Effect } from "effect";
import { notesAccess } from "../utils/notes-list-state";
import type {
  AnnotationEntity,
  ContentReferences,
} from "@app/common/features/page-interactions/types";
import type { SharedNoteSourceListItem } from "@app/common/features/sharing/types";
import type { NotesSourceSelection } from "../types";
import type { NotesListOperationCore } from "./notes-list-operation-core";

type SharedSourcesCore = Pick<
  NotesListOperationCore,
  | "getState"
  | "setState"
  | "getInputs"
  | "getResolvedContentEntityId"
  | "isCurrentContentEntityAnnotation"
  | "hasCachedSelectedSharedNotes"
  | "sharedSourceSelection"
>;

type LoadMember =
  | "getState"
  | "setState"
  | "getInputs"
  | "getResolvedContentEntityId"
  | "isCurrentContentEntityAnnotation"
  | "hasCachedSelectedSharedNotes"
  | "sharedSourceSelection"
  | "deps"
  | "requests"
  | "getPublicTokenForNotesLoad";

function getSharedResourceIdForNotesLoad(
  core: Pick<NotesListOperationCore, "getState">,
): string | undefined {
  const { selectedSource } = core.getState();
  return selectedSource.type === "sharedResource"
    ? selectedSource.sharedResourceId
    : undefined;
}

/**
 * The shared source to select first for a public token: once, the source with
 * the newest grant of the user.
 */
function getInitialSharedSourceSelection(
  core: Pick<
    NotesListOperationCore,
    "getInputs" | "getState" | "sharedSourceSelection"
  >,
  sources: SharedNoteSourceListItem[],
): string | undefined {
  const sharedResourceId = core
    .getInputs()
    .sourceContext?.sharedResourceId?.trim();
  // The start of the list selects this source, and then the reader can change it.
  if (sharedResourceId) return undefined;

  const publicToken = core.getInputs().sourceContext?.publicToken?.trim();
  if (!publicToken) {
    core.sharedSourceSelection.initializedPublicToken = null;
    return undefined;
  }

  const selectedSource = core.getState().selectedSource;
  if (
    selectedSource.type === "sharedResource" &&
    sources.some(
      (source) => source.sharedResourceId === selectedSource.sharedResourceId,
    )
  ) {
    return selectedSource.sharedResourceId;
  }

  if (
    sources.length === 0 ||
    core.sharedSourceSelection.initializedPublicToken === publicToken
  ) {
    return undefined;
  }
  core.sharedSourceSelection.initializedPublicToken = publicToken;

  return sources
    .slice()
    .sort(
      (left, right) =>
        Date.parse(right.currentUserGrantCreatedAt) -
        Date.parse(left.currentUserGrantCreatedAt),
    )[0]?.sharedResourceId;
}

/**
 * Keeps the shared sources of the content, selects the first source, and
 * selects my notes when the selected source no longer exists.
 */
function applySharedNoteSources(
  core: SharedSourcesCore,
  sources: SharedNoteSourceListItem[],
  options: {
    mergeExisting?: boolean;
    allowEmpty?: boolean;
    preserveSelection?: boolean;
  } = {},
): void {
  const state = core.getState();
  if (sources.length === 0 && options.allowEmpty !== true) {
    return;
  }

  const sharedNoteSources = [
    ...new Map(
      [
        ...(options.mergeExisting === true ? state.sharedNoteSources : []),
        ...sources,
      ].map((source) => [source.sharedResourceId, source]),
    ).values(),
  ];
  const contentEntityId = core.getResolvedContentEntityId();
  const isAnnotationTarget = core.isCurrentContentEntityAnnotation();
  const initialSharedResourceId = options.preserveSelection
    ? undefined
    : getInitialSharedSourceSelection(core, sharedNoteSources);

  const selectedSharedResourceId =
    initialSharedResourceId ??
    (state.selectedSource.type === "sharedResource"
      ? state.selectedSource.sharedResourceId
      : null);
  const selectedSourceStillExists =
    options.preserveSelection ||
    selectedSharedResourceId == null ||
    selectedSharedResourceId ===
      core.getInputs().sourceContext?.sharedResourceId?.trim() ||
    core.hasCachedSelectedSharedNotes(selectedSharedResourceId) ||
    sharedNoteSources.some(
      (source) => source.sharedResourceId === selectedSharedResourceId,
    );

  core.setState({
    sharedNoteSources,
    sharedNoteSourcesByContentEntityId: isAnnotationTarget
      ? state.sharedNoteSourcesByContentEntityId
      : {
          ...state.sharedNoteSourcesByContentEntityId,
          [contentEntityId]: sharedNoteSources,
        },
    sharedNoteSourcesContentEntityId: isAnnotationTarget
      ? state.sharedNoteSourcesContentEntityId
      : sharedNoteSources.length > 0
        ? contentEntityId
        : null,
    sharedNoteSourcesLoadState: "success",
    ...(initialSharedResourceId != null
      ? {
          selectedSource: {
            type: "sharedResource" as const,
            sharedResourceId: initialSharedResourceId,
          },
          selectedSharedSourceNotesLoadState: "pristine" as const,
        }
      : {}),
    ...(selectedSourceStillExists
      ? {}
      : {
          selectedSource: { type: "my" },
          selectedSharedSourceNotesLoadState: "pristine",
        }),
  });
}

function applySharedNoteSourcesFromReferences(
  core: SharedSourcesCore,
  references: ContentReferences | void,
): void {
  applySharedNoteSources(core, references?.sharedNoteSources ?? [], {
    mergeExisting: true,
  });
}

const UNEXPECTED_READ_ERROR = "An unexpected error occurred";

/**
 * Shows the answer or the failure of a read, and reports the failure. Both are
 * dropped when the request, the session or the shared page changed.
 */
function readNotes<A>({
  core,
  signal,
  name,
  read,
  success,
  failure,
}: {
  core: Pick<NotesListOperationCore, "deps" | "getPublicTokenForNotesLoad">;
  signal: AbortSignal;
  name: string;
  read: () => Promise<A>;
  success: (value: A) => void;
  failure: (message: string, error: unknown) => void;
}): Effect.Effect<void> {
  return Effect.suspend(() => {
    const { deps } = core;
    const { user, hasAuthSession } = deps.globalLogic.state;
    const token = core.getPublicTokenForNotesLoad();
    const current = () =>
      !signal.aborted &&
      user?.id === deps.globalLogic.state.user?.id &&
      hasAuthSession === deps.globalLogic.state.hasAuthSession &&
      token === core.getPublicTokenForNotesLoad();
    const fail = (error: unknown, message: string) =>
      Effect.sync(() => {
        if (!current()) return;
        deps.bgModules.errorHandling?.events.emitDetached({
          type: "captureError",
          error,
          options: { context: name, errorClass: "red" },
        });
        failure(message, error);
      });
    return cacheRead(read).pipe(
      Effect.map((value) => {
        if (current()) success(value);
      }),
      Effect.catch((error) =>
        fail(error, error instanceof Error ? error.message : String(error)),
      ),
      Effect.catchDefect((error) => fail(error, UNEXPECTED_READ_ERROR)),
      Effect.raceFirst(waitForAbort(signal)),
    );
  });
}

/** Shows the notes that wait in this browser for a new save. */
export const restoreUnsavedNotes = (
  core: Pick<
    NotesListOperationCore,
    "deps" | "getPublicTokenForNotesLoad" | "setState"
  >,
  signal: AbortSignal,
): Effect.Effect<void> =>
  readNotes({
    core,
    signal,
    name: "Error restoring unsaved notes",
    read: () =>
      core.deps.globalLogic.loadUnsavedAnnotationSavesFromLocalStorage(),
    success: () => core.setState({ restoreUnsavedNotesState: "success" }),
    failure: (message) =>
      core.setState({
        restoreUnsavedNotesState: "error",
        restoreUnsavedNotesError: message,
      }),
  });

export function loadNotesListNotes(
  core: Pick<NotesListOperationCore, LoadMember>,
  options?: { force?: boolean },
): Effect.Effect<void> {
  return Effect.gen(function* () {
    const signal = core.requests.notes.start();
    core.setState({ notesLoadState: "running", notesLoadError: null });
    yield* readNotes({
      core,
      signal,
      name: "Error loading notes",
      read: () =>
        core.deps.globalLogic.loadNotesForContentId(
          core.getResolvedContentEntityId(),
          core.getInputs().forceLoadRequestKey != null ||
            options?.force === true,
          core.getPublicTokenForNotesLoad(),
          getSharedResourceIdForNotesLoad(core),
          core.getInputs().sourceContext?.publicNoteId,
        ),
      success: (references) => {
        applySharedNoteSourcesFromReferences(core, references);
        core.setState({
          notesLoadState: "success",
          loadedAccess: notesAccess(core.getInputs()),
        });
      },
      failure: (message, error) => {
        core.deps.services.logger.error("Error loading notes", { error });
        // The read cleared the notes of another access, so submitted notes show.
        core.setState({
          notesLoadState: "error",
          notesLoadError: message,
          loadedAccess: notesAccess(core.getInputs()),
        });
      },
    });
  });
}

/** Loads the shared sources of the content for the signed-in user. */
export function refreshNotesListSharedSources(
  core: Pick<NotesListOperationCore, LoadMember | "resolveContentEntity">,
): Effect.Effect<void> {
  return Effect.gen(function* () {
    const currentUserId = core.deps.globalLogic.state.user?.id;
    if (!currentUserId || core.isCurrentContentEntityAnnotation()) {
      return;
    }

    const contentId = core.getResolvedContentEntityId();
    const contentEntity = core.resolveContentEntity(contentId);
    const externalId =
      contentEntity != null &&
      "external_id" in contentEntity &&
      typeof contentEntity.external_id === "string"
        ? contentEntity.external_id.trim() || undefined
        : undefined;

    const selection = core.getState().selectedSource;
    const signal = core.requests.sharedSources.start();
    core.setState({
      sharedNoteSourcesLoadState: "running",
      sharedNoteSourcesLoadError: null,
    });
    yield* readNotes({
      core,
      signal,
      name: "Error loading shared note sources",
      read: () =>
        core.deps.bgModules.search.listSharedNoteSourcesForContent({
          contentId,
          ...(externalId ? { externalId } : {}),
        }),
      success: ({ sources }) =>
        applySharedNoteSources(core, sources, {
          mergeExisting: true,
          allowEmpty: true,
          preserveSelection: selection !== core.getState().selectedSource,
        }),
      failure: (message, error) => {
        core.deps.services.logger.error("Error loading shared note sources", {
          error,
        });
        core.setState({
          sharedNoteSourcesLoadState: "error",
          sharedNoteSourcesLoadError: message,
        });
      },
    });
  });
}

export function beginNotesListSourceSelection(
  core: Pick<
    NotesListOperationCore,
    "getInputs" | "getState" | "setState" | "requests" | "sharedSourceSelection"
  >,
  source: NotesSourceSelection,
): void {
  const { contentEntityId } = core.getInputs();
  core.sharedSourceSelection.readerChoice = { contentEntityId, source };
  core.requests.notes.cancel();
  core.requests.selectedSource.cancel();
  if (core.getState().notesLoadState === "running")
    core.setState({ notesLoadState: "pristine" });
}

/** Selects a shared source and loads its notes when no cache has them. */
export function selectNotesListSharedSource(
  core: Pick<NotesListOperationCore, LoadMember>,
  sharedResourceId: string,
): Effect.Effect<void> {
  return Effect.gen(function* () {
    const selectedSource = {
      type: "sharedResource",
      sharedResourceId,
    } as const;
    beginNotesListSourceSelection(core, selectedSource);
    const signal = core.requests.selectedSource.start();
    core.setState({
      selectedSource,
      isSourceDropdownOpen: false,
      selectedSharedSourceNotesLoadState: "pristine",
      selectedSharedSourceNotesLoadError: null,
    });

    if (
      core.getState().loadedAccess &&
      core.hasCachedSelectedSharedNotes(sharedResourceId)
    ) {
      core.setState({ selectedSharedSourceNotesLoadState: "success" });
      return;
    }

    core.setState({
      selectedSharedSourceNotesLoadState: "running",
      selectedSharedSourceNotesLoadError: null,
    });
    yield* readNotes({
      core,
      signal,
      name: "Error loading shared notes",
      read: () =>
        core.deps.globalLogic.loadNotesForContentId(
          core.getResolvedContentEntityId(),
          true,
          core.getPublicTokenForNotesLoad(),
          sharedResourceId,
          core.getInputs().sourceContext?.publicNoteId,
        ),
      success: (references) => {
        applySharedNoteSourcesFromReferences(core, references);
        core.setState({
          selectedSharedSourceNotesLoadState: "success",
          loadedAccess: notesAccess(core.getInputs()),
        });
      },
      failure: (message, error) => {
        core.deps.services.logger.error("Error loading shared notes", {
          error,
        });
        core.setState({
          selectedSharedSourceNotesLoadState: "error",
          selectedSharedSourceNotesLoadError: message,
          loadedAccess: notesAccess(core.getInputs()),
        });
      },
    });
  });
}

/**
 * Loads the public profiles of the note authors once for each set of
 * authors, and again after a failed load.
 */
export async function loadNotesListAuthorProfiles(
  core: Pick<
    NotesListOperationCore,
    "deps" | "getSignal" | "requestedAuthorProfileKeys"
  >,
  notes: AnnotationEntity[],
): Promise<void> {
  const userIds = [
    ...new Set(
      notes
        .map((note) => note.user_id)
        .filter((userId): userId is string => {
          return typeof userId === "string" && userId.length > 0;
        }),
    ),
  ];

  if (userIds.length === 0) {
    return;
  }

  const requestKey = userIds.slice().sort().join(":");
  if (core.requestedAuthorProfileKeys.has(requestKey)) {
    return;
  }
  core.requestedAuthorProfileKeys.add(requestKey);

  const signal = core.getSignal();
  try {
    await core.deps.globalLogic.loadPublicUserProfilesByIds(userIds);
  } catch (error) {
    core.requestedAuthorProfileKeys.delete(requestKey);
    if (signal.aborted) return;
    core.deps.services.logger.error(
      "Error loading annotation author profiles",
      { error },
    );
  }
}
