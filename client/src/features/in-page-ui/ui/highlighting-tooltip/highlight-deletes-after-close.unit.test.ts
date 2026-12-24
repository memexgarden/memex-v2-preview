import { expect, it, vi } from "vitest";
import { keyDown, primaryModifier } from "./test-highlighting-tooltip";
import { setupTooltipApp } from "./test-tooltip-app";

it("deletes the stored highlight and its note after the tooltip closes", async () => {
  const app = await setupTooltipApp();
  const { tooltip, globalLogic, server, errors, storedIds } = app;
  const { noteId, selectorId } = await app.highlight("Selected words");
  await tooltip.handleHighlightClick({ contentId: selectorId });
  expect(tooltip.state.clickedSelectorId).toBe(selectorId);
  const started = Promise.withResolvers<void>();
  const answer = Promise.withResolvers<void>();
  server.beforeDelete = () => {
    started.resolve();
    return answer.promise;
  };

  void tooltip.deleteHighlight();
  await started.promise;
  await tooltip.cleanup();
  expect(await storedIds()).toEqual([noteId, selectorId]);
  answer.resolve();

  await expect.poll(storedIds).toEqual([]);
  await vi.waitFor(() =>
    expect(globalLogic.state.contentEntities[selectorId]).toBeUndefined(),
  );
  expect(globalLogic.state.contentEntities[noteId]).toBeUndefined();
  expect(errors).toEqual([]);
}, 30_000);

it("deletes each undone highlight at close and reports the refused one", async () => {
  const app = await setupTooltipApp();
  const { tooltip, server, errors, storedIds } = app;
  const first = await app.highlight("Selected words");
  const second = await app.highlight("More words");
  keyDown("z", primaryModifier());
  keyDown("z", primaryModifier());
  expect(tooltip.state.pendingDeletes).toHaveLength(2);
  expect(await storedIds()).toContain(first.noteId);
  // The undo deletes the last highlight first.
  server.beforeDelete = async (id) => {
    if (id === second.noteId) throw new Error("offline");
  };

  await tooltip.cleanup();

  await vi.waitFor(() =>
    expect(errors).toEqual(["Could not delete highlights."]),
  );
  expect(await storedIds()).not.toContain(first.noteId);
  expect(await storedIds()).toContain(second.noteId);
}, 30_000);
