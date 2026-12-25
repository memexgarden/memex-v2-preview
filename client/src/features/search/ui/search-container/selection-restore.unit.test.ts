// @vitest-environment happy-dom
import { expect, it, onTestFinished } from "vitest";
import { SearchSelectionController } from "./selection-controller";
import { createSearchLogicHarness, ids } from "./test-search-logic";

const STORED = [ids[0]];

/** A dashboard whose stored selection arrives when the test gives it. */
async function startRestore() {
  const reading = Promise.withResolvers<void>();
  const stored = Promise.withResolvers<string[]>();
  const saved: string[][] = [];
  const selection = new SearchSelectionController({
    getSelectedContentIds: () => {
      reading.resolve();
      return stored.promise;
    },
    setSelectedContentIds: async (selectedIds) => void saved.push(selectedIds),
  });
  const { logic, dispose } = await createSearchLogicHarness({
    inputs: { selectionController: selection },
  });
  onTestFinished(dispose);
  const started = logic.initialize();
  await reading.promise;
  return {
    selection,
    saved,
    selected: () => selection.getStateSnapshot().selectedContentIds,
    finishRead: () => {
      stored.resolve(STORED);
      return started;
    },
  };
}

it("restores the stored selection", async () => {
  const { selected, saved, finishRead } = await startRestore();
  await finishRead();
  expect(selected()).toEqual(STORED);
  expect(saved).toEqual([]);
});

it("keeps a selection that the user makes during the read", async () => {
  const { selection, selected, saved, finishRead } = await startRestore();
  selection.toggleSelection(ids[1]);
  await finishRead();
  expect(selected()).toEqual([ids[1]]);
  expect(saved).toEqual([[ids[1]]]);
});

it("keeps an empty selection that the user ends with during the read", async () => {
  const { selection, selected, finishRead } = await startRestore();
  selection.toggleSelection(ids[1]);
  selection.toggleSelection(ids[1]);
  await finishRead();
  expect(selected()).toEqual([]);
});
