import { onTestFinished } from "vitest";
import { EventEmitter } from "@app/common/features/core/events/event-emitter";
import type { SharedLibraryEntryLinkListItem } from "@app/common/features/sharing/types";
import type { BackgroundModuleRemoteInterfaces } from "@/features/core/live/background-worker/types";
import type { ErrorHandlingBackgroundEvent } from "@/features/error-handling/logic/types";
import { setupGlobalUILogicTest } from "@/features/global-ui-state/ui/test-fixtures/global-ui-harness";
import {
  createRpcClient,
  createRpcServer,
} from "@/features/web-extension-rpc/utils/web-extension-rpc";
import { DirectRpcTransport } from "@/features/web-extension-rpc/utils/transports/direct";
import {
  NotesListViewLogic,
  type NotesListViewLogicDependencies,
} from "./notes-list-view-logic";
import type { NotesListViewLogicProps } from "../utils/notes-list-view-state";

export const CONTENT_ID = "content-1";

/** A shared notes link of `CONTENT_ID`. */
export function buildShareLink(
  overrides?: Partial<SharedLibraryEntryLinkListItem>,
): SharedLibraryEntryLinkListItem {
  return {
    sharedResourceId: "shared-1",
    accessMode: "public_link",
    title: "Reading notes",
    libraryEntryId: "library-entry-1",
    contentId: CONTENT_ID,
    contentType: "web",
    createdAt: "2026-12-20T08:00:00.000Z",
    publicToken: "public-token-1",
    ...overrides,
  };
}

/**
 * A NotesListViewLogic on a global UI Logic without a signed-in user. The
 * view Logic reports errors over an RPC transport of its own, and
 * `capturedErrors` collects the reports. `initialInputs` are the inputs it
 * started with.
 */
export async function setupNotesListViewLogicTest(options?: {
  inputs?: Partial<NotesListViewLogicProps>;
  search?: NotesListViewLogicDependencies["bgModules"]["search"];
  clipboard?: NotesListViewLogicDependencies["services"]["clipboard"];
  /** Leaves the Logic before its initialization. */
  skipInitialize?: boolean;
}) {
  const { globalLogic } = await setupGlobalUILogicTest();
  const capturedErrors: ErrorHandlingBackgroundEvent[] = [];
  const errorHandlingEvents = new EventEmitter<ErrorHandlingBackgroundEvent>();
  errorHandlingEvents.listen((event) => {
    capturedErrors.push(event);
  });
  const rpcTransport = new DirectRpcTransport();
  const disposeRpcServer = createRpcServer(rpcTransport, {
    errorHandling: { events: errorHandlingEvents, remoteInterface: {} },
    userProfile: { events: new EventEmitter<unknown>(), remoteInterface: {} },
  });
  const { errorHandling, userProfile, search } =
    createRpcClient<BackgroundModuleRemoteInterfaces>(rpcTransport);
  const initialInputs: NotesListViewLogicProps = {
    initialNewNoteContentPresent: false,
    browserWindow: window,
    contentEntityId: CONTENT_ID,
    resolvedContentEntityId: CONTENT_ID,
    canUseNamedEntityIndexing: false,
    namedEntityAssociationsSearch: {
      enrichSearchResultsRelatedContent: async () => {
        throw new Error("No named entity search in this test");
      },
    },
    shouldShowNamedEntitiesOption: true,
    share: {
      canShareNotes: false,
      globalContentEntityId: CONTENT_ID,
      resolvedContentEntity: undefined,
      refreshSharedNoteSourcesForCurrentContent: async () => undefined,
      updateSharedNoteSourceTitle: () => undefined,
    },
    ...options?.inputs,
  };
  const logic = new NotesListViewLogic({
    globalLogic,
    bgModules: {
      errorHandling,
      userProfile,
      search: options?.search ?? search,
    },
    services: {
      clipboard:
        options?.clipboard ??
        ({} as NotesListViewLogicDependencies["services"]["clipboard"]),
    },
    initialInputs,
  });
  if (options?.skipInitialize !== true) {
    await logic.initialize();
  }

  onTestFinished(async () => {
    await logic.cleanup();
    disposeRpcServer();
    rpcTransport.destroy();
  });

  return { logic, globalLogic, capturedErrors, initialInputs };
}
