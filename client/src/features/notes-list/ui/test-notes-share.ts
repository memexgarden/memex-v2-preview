import { onTestFinished } from "vitest";
import type { SharedLibraryEntryLinkListItem } from "@app/common/features/sharing/types";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import {
  NotesShareLogic,
  type NotesShareLogicDependencies,
  type NotesShareLogicInputs,
} from "../notes-share-logic";
import {
  buildShareLink,
  CONTENT_ID,
  setupNotesListViewLogicTest,
} from "./test-notes-list-view-logic";

type SearchModule = NotesShareLogicDependencies["bgModules"]["search"];

/**
 * The share part of a notes list for `CONTENT_ID`. `calls` records the
 * requests, the copied texts and the calls to the notes in their order.
 */
export async function setupNotesShareTest(options?: {
  link?: Partial<SharedLibraryEntryLinkListItem>;
  search?: Partial<SearchModule>;
  inputs?: Partial<NotesShareLogicInputs>;
}) {
  const calls: unknown[] = [];
  const { logic: view, globalLogic } = await setupNotesListViewLogicTest();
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
  const inputs: NotesShareLogicInputs = {
    canShareCurrentContentEntity: true,
    globalContentEntityId: CONTENT_ID,
    resolvedContentEntity: { id: CONTENT_ID, type: "web" } as ContentEntity,
    ...options?.inputs,
  };
  const share = new NotesShareLogic({
    viewLogic: view,
    notesLogic: {
      refreshSharedNoteSourcesForCurrentContent: async () => {
        calls.push("refresh sources");
      },
      updateSharedNoteSourceTitle: (sharedResourceId, title) => {
        calls.push({ sourceTitle: [sharedResourceId, title] });
      },
    },
    globalLogic,
    bgModules: { search },
    services: {
      clipboard: {
        copyText: async (text: string) => {
          calls.push({ copy: text });
        },
      } as NotesShareLogicDependencies["services"]["clipboard"],
    },
    initialInputs: inputs,
  });
  const start = () => Promise.all([view.initialize(), share.initialize()]);
  const stop = () => Promise.all([view.cleanup(), share.cleanup()]);
  onTestFinished(() => share.cleanup());
  await start();
  return { share, view, globalLogic, calls, inputs, start, stop };
}
