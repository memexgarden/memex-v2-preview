// @vitest-environment happy-dom
import { expect, it, onTestFinished } from "vitest";
import { InMemoryErrorHandlingService } from "@/features/error-handling/services/in-memory-error-handling-service";
import type { BrowserStorageArea } from "@/features/local-storage/storage/types";
import { SearchPersistenceBackgroundLogic } from "../../logic/search-persistence-background-logic";
import { SearchStorage } from "../../storage/search-storage";
import { SearchSelectionController } from "./selection-controller";
import { createSearchLogicHarness, ids } from "./test-search-logic";

const STORED = [ids[0]];

const STORAGE_KEY = "selected-search-content-ids";

/** A dashboard with a browser storage that answers when the test allows it. */
async function startRestore() {
  const reading = Promise.withResolvers<void>();
  const answer = Promise.withResolvers<void>();
  const stored: Record<string, unknown> = { [STORAGE_KEY]: STORED };
  const persistence = new SearchPersistenceBackgroundLogic({
    storage: new SearchStorage({
      storage: {
        get: async (key: string) => {
          const values = { [key]: stored[key] };
          reading.resolve();
          await answer.promise;
          return values;
        },
        set: async (values: Record<string, unknown>) => {
          Object.assign(stored, values);
        },
      } as BrowserStorageArea,
      browserLocalStorage: null,
    }),
    errorHandling: new InMemoryErrorHandlingService(),
  });
  const selection = new SearchSelectionController(persistence.remoteInterface);
  const { logic, dispose } = await createSearchLogicHarness({
    inputs: { selectionController: selection },
  });
  onTestFinished(dispose);
  const started = logic.initialize();
  await reading.promise;
  return {
    selection,
    saved: () => stored[STORAGE_KEY],
    selected: () => selection.getStateSnapshot().selectedContentIds,
    finishRead: () => {
      answer.resolve();
      return started;
    },
  };
}

it("restores the stored selection", async () => {
  const { selected, saved, finishRead } = await startRestore();
  await finishRead();
  expect(selected()).toEqual(STORED);
  expect(saved()).toEqual(STORED);
});

it("keeps a selection that the user makes during the read", async () => {
  const { selection, selected, saved, finishRead } = await startRestore();
  selection.toggleSelection(ids[1]);
  await finishRead();
  expect(selected()).toEqual([ids[1]]);
  expect(saved()).toEqual([ids[1]]);
});

it("keeps an empty selection that the user ends with during the read", async () => {
  const { selection, selected, finishRead } = await startRestore();
  selection.toggleSelection(ids[1]);
  selection.toggleSelection(ids[1]);
  await finishRead();
  expect(selected()).toEqual([]);
});
