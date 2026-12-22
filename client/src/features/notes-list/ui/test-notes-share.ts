import type { SharedLibraryEntryLinkListItem } from "@app/common/features/sharing/types";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import type { NotesListViewLogicDependencies } from "../notes-list-view-logic";
import type { NotesShareInputs } from "../utils/notes-list-view-state";
import {
  buildShareLink,
  CONTENT_ID,
  setupNotesListViewLogicTest,
} from "./test-notes-list-view-logic";

type SearchModule = NotesListViewLogicDependencies["bgModules"]["search"];

/**
 * The share part of a notes list for `CONTENT_ID`. `calls` records the
 * requests, the copied texts and the calls to the notes in their order.
 */
export async function setupNotesShareTest(options?: {
  link?: Partial<SharedLibraryEntryLinkListItem>;
  search?: Partial<SearchModule>;
  inputs?: Partial<NotesShareInputs>;
}) {
  const calls: unknown[] = [];
  const search = {
    ensureSharedLibraryEntryLink: async (input: unknown) => {
      calls.push({ ensure: input });
      return buildShareLink(options?.link);
    },
    listSharedResourceGrants: async (input: unknown) => {
      calls.push({ grants: input });
      return { grants: [] };
    },
    updateSharedLibraryEntryLinkMetadata: async (input: unknown) => {
      calls.push({ title: input });
    },
    updateSharedLibraryEntryLinkPermission: async (input: unknown) => {
      calls.push({ permission: input });
      return { accessMode: "granted" };
    },
    createSharedLibraryEntryInvite: async (input: unknown) => {
      calls.push({ invite: input });
      return { inviteId: "invite 1" };
    },
    deleteSharedResourceGrant: async (input: unknown) => {
      calls.push({ removeGrant: input });
    },
    ...options?.search,
  } as unknown as SearchModule;
  const {
    logic: view,
    globalLogic,
    initialInputs: inputs,
  } = await setupNotesListViewLogicTest({
    search,
    clipboard: {
      copyText: async (text: string) => {
        calls.push({ copy: text });
      },
    } as NotesListViewLogicDependencies["services"]["clipboard"],
    inputs: {
      share: {
        canShareNotes: true,
        globalContentEntityId: CONTENT_ID,
        resolvedContentEntity: { id: CONTENT_ID, type: "web" } as ContentEntity,
        refreshSharedNoteSourcesForCurrentContent: async () => {
          calls.push("refresh sources");
        },
        updateSharedNoteSourceTitle: (sharedResourceId, title) => {
          calls.push({ sourceTitle: [sharedResourceId, title] });
        },
        ...options?.inputs,
      },
    },
  });
  const start = () => view.initialize();
  const stop = () => view.cleanup();
  return {
    share: view.plugins.share,
    view,
    globalLogic,
    calls,
    inputs,
    start,
    stop,
  };
}
