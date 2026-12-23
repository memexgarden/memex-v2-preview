import { onTestFinished, vi } from "vitest";
import type {
  AnnotationEntity,
  ContentEntity,
  ContentEntityReference,
  ContentReferences,
} from "@app/common/features/page-interactions/types";
import type { SharedNoteSourceListItem } from "@app/common/features/sharing/types";
import { createAppRuntimeConfig } from "@/features/core/live/create-app-runtime-config";
import type { NotesListProps } from "../utils/logic-types";
import { NotesListLogic } from "./notes-list-logic";

export const CONTENT_ID = "content-1";

/** A shared notes source of `CONTENT_ID` that the user can write to. */
export function buildSharedSource(
  sharedResourceId: string,
  overrides?: Partial<SharedNoteSourceListItem>,
): SharedNoteSourceListItem {
  return {
    sharedResourceId,
    ownerUserId: `owner-${sharedResourceId}`,
    currentUserRole: "writer",
    currentUserGrantCreatedAt: "2026-12-20T08:00:00.000Z",
    participants: [],
    ...overrides,
  };
}

/** References of the notes load that only list shared note sources. */
export function referencesWithSources(
  sources: SharedNoteSourceListItem[],
): ContentReferences {
  return { contentEntities: [], tagEntities: [], sharedNoteSources: sources };
}

/** An editor that records the calls of the Logic in `calls`. */
export function buildEditor(options?: {
  id?: string;
  content?: unknown;
  isEmpty?: boolean;
}) {
  const calls: string[] = [];
  const editor = {
    getEditorId: () => options?.id ?? "notes-list-note-1",
    getEditorJSONState: () =>
      "content" in (options ?? {}) ? options?.content : { type: "doc" },
    isEmpty: () => options?.isEmpty ?? false,
    clearContent: () => calls.push("clearContent"),
    cancelEdit: () => calls.push("cancelEdit"),
    focus: () => calls.push("focus"),
    addMention: (mention: unknown) => {
      calls.push(`mention ${JSON.stringify(mention)}`);
    },
  };
  return { editor, calls };
}

type FakeGlobalState = {
  user: { id: string } | null;
  hasAuthSession: boolean;
  contentEntities: Record<string, ContentEntity>;
  publicTokenByContentEntityId: Record<string, string>;
  referencesByContentEntityId: Record<
    string,
    { contentEntityIds: ContentEntityReference[] }
  >;
  notesLoadStateByContentEntityId: Record<string, string>;
};

/**
 * A NotesListLogic on a fake global Logic. The fake global Logic records
 * its calls with `vi.fn`, and the test can change `globalState` and the
 * fake functions before or after the initial load. `loadNotesForContentId`
 * and `listSharedNoteSourcesForContent` give the initial load results.
 */
export async function setupNotesListLogicTest(options?: {
  inputs?: Partial<NotesListProps>;
  globalState?: Partial<FakeGlobalState>;
  loadNotesForContentId?: (
    ...args: unknown[]
  ) => Promise<ContentReferences | void>;
  listSharedNoteSourcesForContent?: (input: {
    contentId: string;
    externalId?: string;
  }) => Promise<{ sources: SharedNoteSourceListItem[] }>;
  loadUnsavedAnnotationSaves?: () => Promise<void>;
  /** Leaves the Logic before its initial load. */
  skipInitialize?: boolean;
}) {
  const globalState: FakeGlobalState = {
    user: null,
    hasAuthSession: false,
    contentEntities: {},
    publicTokenByContentEntityId: {},
    referencesByContentEntityId: {},
    notesLoadStateByContentEntityId: {},
    ...options?.globalState,
  };
  const editors: Record<string, ReturnType<typeof buildEditor>["editor"]> = {};
  const globalLogic = {
    state: globalState,
    loadNotesForContentId: vi.fn(
      options?.loadNotesForContentId ??
        (async (): Promise<ContentReferences | void> => undefined),
    ),
    loadUnsavedAnnotationSavesFromLocalStorage: vi.fn(
      options?.loadUnsavedAnnotationSaves ?? (async () => undefined),
    ),
    retryUnsavedAnnotationSaves: vi.fn(async (noteIds: string[]) => ({
      succeeded: noteIds,
      failed: [] as string[],
    })),
    loadPublicUserProfilesByIds: vi.fn(async (_userIds: string[]) => {}),
    isActionAllowed: vi.fn((_options?: unknown) => true),
    generateContentId: vi.fn(async (_type: string) => "new-note-1"),
    getActiveEditor: vi.fn(
      (): ReturnType<typeof buildEditor>["editor"] | null => null,
    ),
    getEditor: vi.fn((editorId: string) => editors[editorId] ?? null),
    setActiveEditorId: vi.fn((_editorId: string | null) => {}),
    saveNoteToPage: vi.fn(
      async (
        _content: unknown,
        _contentId: string,
        _noteId: string | undefined,
        _exists: boolean,
        _options?: unknown,
      ) => {},
    ),
    deleteAnnotation: vi.fn(async (_id: AnnotationEntity["id"]) => {}),
    setNotePrivate: vi.fn(
      async (_noteId: string, _isPrivate: boolean, _options: unknown) => {},
    ),
  };
  const listSharedNoteSourcesForContent = vi.fn(
    options?.listSharedNoteSourcesForContent ??
      (async () => ({ sources: [] as SharedNoteSourceListItem[] })),
  );
  const logger = { error: vi.fn((_message: string, _data?: unknown) => {}) };
  const clipboard = {
    copyText: vi.fn(async (_text: string) => {}),
    copyRichContent: vi.fn(async (_content: unknown, _options: unknown) => {}),
  };
  const captureErrors = vi.fn((_event: unknown) => {});
  const showMessage = vi.fn((_event: unknown) => {});
  const initialInputs = {
    contentEntityId: CONTENT_ID,
    events: { emitDetached: showMessage },
    ...options?.inputs,
  } as unknown as NotesListProps;
  const deps = {
    services: { logger, clipboard, runtimeConfig: createAppRuntimeConfig() },
    storage: {},
    bgModules: {
      search: { listSharedNoteSourcesForContent },
      errorHandling: { events: { emitDetached: captureErrors } },
    },
    globalLogic,
    initialInputs,
  };
  const logic = new NotesListLogic(deps as never);
  if (!options?.skipInitialize) {
    await logic.initialize();
    logic.plugins.confirmation.mountDialog();
  }

  onTestFinished(async () => {
    await logic.cleanup();
  });

  return {
    logic,
    globalLogic,
    globalState,
    editors,
    listSharedNoteSourcesForContent,
    logger,
    clipboard,
    captureErrors,
    showMessage,
    initialInputs,
  };
}
