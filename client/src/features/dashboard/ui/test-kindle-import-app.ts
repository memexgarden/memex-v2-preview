import { onTestFinished } from "vitest";
import type { BackgroundModuleRemoteInterfaces } from "@/features/core/live/background-worker/types";
import type { ContentScriptRemoteInterface } from "@/features/core/live/content-script/types";
import type { OptionsScriptRemoteInterface } from "@/features/core/live/options-script/types";
import { createAppUICapabilities } from "@/features/core/live/ui/app-ui-capabilities";
import type { ExtUIEvent } from "@/features/core/live/ui/types";
import { setupSharedReadApp } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { KindleClippingsToolBackgroundLogic } from "@/features/kindle-clippings/logic/kindle-clippings-tool-background-logic";
import { openKindleClippingsStorage } from "@/features/kindle-clippings/storage/test-kindle-clippings-storage";
import type { StoredKindleClippingsImportState } from "@/features/kindle-clippings/storage/types";
import {
  createRpcClient,
  createRpcServer,
} from "@/features/web-extension-rpc/utils/web-extension-rpc";
import { DirectRpcTransport } from "@/features/web-extension-rpc/utils/transports/direct";
import { DashboardBootLogic } from "./dashboard-boot-logic";

// Cleanup stops state notifications, but a submitted import can still finish.
export class KindleImportBootLogic extends DashboardBootLogic {
  private readonly completion = Promise.withResolvers<void>();
  readonly importFinished = this.completion.promise;

  protected override executeTask(
    ...args: Parameters<DashboardBootLogic["executeTask"]>
  ) {
    const task = super.executeTask(...args);
    if (args[0] === "kindleAuthIntentImport") this.completion.resolve(task);
    return task;
  }
}

const BOOK_KEY = "attention";
export const STORED_IMPORT: Omit<StoredKindleClippingsImportState, "id"> = {
  savedAt: 2_000,
  manualImportStartedAt: 1_500,
  sourceText: "",
  filename: null,
  format: "csv",
  shouldEnrich: false,
  dateFilterFromPreset: "beginning",
  dateFilterToPreset: "today",
  lastSuccessfulParseAt: null,
  parsed: {
    books: [
      {
        clientBookKey: BOOK_KEY,
        title: "The Book",
        isbn_13: ["9780306406157"],
      },
    ],
    highlights: [
      {
        id: "clipping-1",
        bookKey: BOOK_KEY,
        title: "The Book",
        type: "highlight",
        content: "A saved highlight",
        rawMetadata: "",
        sourceIndex: 0,
      },
    ],
    rawBlockCount: 1,
    parsedBlockCount: 1,
  },
  bookMetadata: [],
  selectedBookKey: null,
  query: "",
  notice: null,
};

export function newIsbn(): string {
  const digits = `978${String(crypto.getRandomValues(new Uint32Array(1))[0])
    .padStart(9, "0")
    .slice(-9)}`;
  const sum = [...digits].reduce(
    (total, digit, index) => total + Number(digit) * (index % 2 ? 3 : 1),
    0,
  );
  return `${digits}${(10 - (sum % 10)) % 10}`;
}

/** The import with a book and a highlight that no other test uses. */
function buildStoredImport(): typeof STORED_IMPORT {
  const { parsed } = STORED_IMPORT;
  return {
    ...STORED_IMPORT,
    parsed: {
      ...parsed,
      books: parsed.books.map((book) => ({ ...book, isbn_13: [newIsbn()] })),
      highlights: parsed.highlights.map((highlight) => ({
        ...highlight,
        id: crypto.randomUUID(),
      })),
    },
  };
}

/** The app with a Kindle import in the browser storage. */
export async function setupKindleImportApp() {
  const app = await setupSharedReadApp();
  const { globalLogic, capturedErrors } = app;
  const clippings = await openKindleClippingsStorage();
  onTestFinished(() => clippings.close());

  const transport = new DirectRpcTransport();
  const background = new KindleClippingsToolBackgroundLogic({
    webExtAPIs: app.webExtAPIs,
    services: app.services,
    storage: app.storage,
    contentScriptRpcClient:
      createRpcClient<ContentScriptRemoteInterface>(transport),
    optionsScriptRpcClient:
      createRpcClient<OptionsScriptRemoteInterface>(transport),
    kindleClippingsStorage: clippings.storage,
  });
  const stopServer = createRpcServer(transport, {
    kindleClippingsTool: background,
  });
  onTestFinished(async () => {
    await background.cleanup();
    stopServer();
    transport.destroy();
  });
  const { kindleClippingsTool } =
    createRpcClient<BackgroundModuleRemoteInterfaces>(transport);
  const storedImport = buildStoredImport();
  await kindleClippingsTool.saveLastImportState(storedImport);

  const messages: ExtUIEvent[] = [];
  globalLogic.events.listen((event) => {
    if (event.type === "showError") messages.push(event);
  });
  const uiCapabilities = createAppUICapabilities();
  const { errorHandling, pageInteractions } = app.bgModules;
  return {
    ...app,
    storedImport,
    uiCapabilities,
    // A spread of the RPC client copies no modules, so the used ones are named.
    bgModules: {
      ...app.bgModules,
      errorHandling,
      pageInteractions,
      kindleClippingsTool,
    },
    messages,
    clippingsStorage: clippings.storage,
    storedRows: clippings.rows,
    reports: () =>
      capturedErrors.filter(
        (event) =>
          event.type === "captureError" &&
          event.options?.context?.includes("Kindle import"),
      ),
    importedEntities: () =>
      Object.values(globalLogic.state.contentEntities).map((entity) => ({
        type: entity.type,
        saveState:
          "kindleImportSaveState" in entity
            ? entity.kindleImportSaveState
            : undefined,
      })),
  };
}
