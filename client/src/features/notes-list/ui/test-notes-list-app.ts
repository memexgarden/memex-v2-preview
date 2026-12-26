import { onTestFinished } from "vitest";
import { createAppRuntimeConfig } from "@/features/core/live/create-app-runtime-config";
import { buildTestEntitlements } from "@/features/global-ui-state/ui/test-fixtures/content-script-harness";
import {
  buildSavedPage,
  seedOwnNote,
  setupSharedReadApp,
} from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { DEFAULT_NOTES_EDITOR_ID } from "../types";
import type { NotesListProps } from "../utils/logic-types";
import { NotesListLogic } from "./notes-list-logic";
import { buildEditor } from "./test-notes-list-logic";

export const SOURCES = "list-shared-note-sources-for-content";

/** A notes list of the first user on a saved page with one own note. */
export async function setupNotesList(options?: {
  signedOut?: boolean;
  sourceContext?: NotesListProps["sourceContext"];
}) {
  const app = await setupSharedReadApp({
    entitlements: buildTestEntitlements(),
    signedOut: options?.signedOut,
  });
  const { globalLogic, cloud, modules } = app;
  const { note, page, externalId } = await seedOwnNote(app);
  globalLogic.addContentEntitiesToCache([buildSavedPage(page, externalId)]);
  cloud.setMockResponse(SOURCES, { sources: [] });

  let inputs: Partial<NotesListProps> = {
    contentEntityId: page,
    sourceContext: options?.sourceContext,
    events: globalLogic.events as NotesListProps["events"],
  };
  const withAccount = () =>
    ({
      ...inputs,
      currentUserId: globalLogic.state.user?.id,
      hasAuthSession: globalLogic.state.hasAuthSession,
      cachedPublicToken:
        globalLogic.state.publicTokenByContentEntityId[inputs.contentEntityId!],
    }) as NotesListProps;
  const logic = new NotesListLogic({
    globalLogic,
    storage: {},
    services: {
      logger: app.logger,
      runtimeConfig: createAppRuntimeConfig(),
    },
    bgModules: {
      search: modules.search.remoteInterface,
      errorHandling: modules.errorHandling,
    },
    initialInputs: withAccount(),
  } as never);
  onTestFinished(() => logic.cleanup());
  const changeInputs = (change: Partial<NotesListProps>) => {
    inputs = { ...inputs, ...change };
    return withAccount();
  };
  const newNoteEditor = buildEditor({
    id: DEFAULT_NOTES_EDITOR_ID,
    content: { type: "doc", content: [{ type: "paragraph" }] },
  });
  const openNewNote = () => {
    globalLogic.registerEditor(
      DEFAULT_NOTES_EDITOR_ID,
      newNoteEditor.editor as never,
    );
    globalLogic.setActiveEditorId(DEFAULT_NOTES_EDITOR_ID);
  };
  const noteIds = () =>
    globalLogic.state.referencesByContentEntityId[page]?.contentEntityIds.map(
      ({ id }) => id,
    );
  return {
    ...app,
    logic,
    note,
    page,
    externalId,
    changeInputs,
    newNoteEditor,
    openNewNote,
    noteIds,
  };
}
