import { expect, it, vi } from "vitest";
import {
  runOnTestServer,
  seedOwnNote,
} from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { watchCloudCalls } from "@/features/global-ui-state/ui/test-fixtures/cloud-call-watch";
import { ResultCardShellLogic } from "../result-cards/result-card-shell-logic";
import { annotation } from "../result-cards/test-result-card-shell";
import type { SearchResultEntity } from "../../types";
import { setupSearchApp } from "./test-search-app";

runOnTestServer();

/** A search of the first user next to a private note of the second user. */
async function startWithForeignNote() {
  const app = await setupSearchApp();
  const { note } = await seedOwnNote({ ...app, firstUser: app.secondUser });
  await app.sql.query(
    `update public.content_entities
        set metadata = metadata || '{"private": true}' where id = $1`,
    [note],
  );
  await app.logic.initialize();
  return { ...app, note };
}

const saveFailure = {
  type: "showError",
  errorCategory: "red",
  message: expect.stringMatching(/^Could not save content: .+/),
};

it("shows why another person's note could not be added to the library", async () => {
  const { logic, note, shownErrors } = await startWithForeignNote();

  await expect(logic.saveAnnotationToLibrary(note)).resolves.toBeUndefined();

  expect(shownErrors).toEqual([saveFailure]);
}, 30_000);

it("shows and reports why an unsaved result could not be saved", async () => {
  const { logic, note, firstUser, reportsOf, shownErrors } =
    await startWithForeignNote();

  // The search names the reader as the owner of each result.
  const saved = logic.saveUnsavedResult({
    id: note,
    type: "annotation",
    user_id: firstUser.id,
    content: { type: "doc", content: [] },
    unsaved: true,
  } as unknown as SearchResultEntity);
  await expect(saved).resolves.toBeUndefined();

  expect(shownErrors).toEqual([
    {
      ...saveFailure,
      message: expect.stringContaining(
        "This item cannot be saved to your account.",
      ),
    },
  ]);
  await expect
    .poll(() => reportsOf("save-unsaved-result"))
    .toEqual(["search:save-unsaved-result"]);
}, 30_000);

it("reports a refused save once after the result card closes", async () => {
  const app = await startWithForeignNote();
  const server = watchCloudCalls(app);
  const save = server.holdRequest("save-content-entity");
  const entity = {
    ...annotation,
    id: app.note,
    user_id: app.firstUser.id,
    unsaved: true,
  };
  const card = new ResultCardShellLogic({ initialInputs: { entity } });
  await card.initialize();
  const submitted = card.saveUnsavedResult({
    entity,
    saveUnsavedResult: app.logic.saveUnsavedResult,
  });
  await save.reached;
  await card.cleanup();
  save.release();
  await expect(submitted).resolves.toBeUndefined();
  expect(
    server.calls.filter((name) => name === "save-content-entity"),
  ).toHaveLength(1);
  expect(app.shownErrors).toEqual([saveFailure]);
  await expect
    .poll(() => app.reportsOf("save-unsaved-result"))
    .toEqual(["search:save-unsaved-result"]);
}, 30_000);

it.each(["the results", "the search field"])(
  "Enter in %s selects the summary of a result in the summary mode",
  async (place) => {
    const onSelect = vi.fn();
    const app = await setupSearchApp(undefined, { onSelect });
    const { page } = await seedOwnNote(app);
    const { logic } = app;
    const press = (key: string) => ({
      key,
      preventDefault: () => {},
      stopPropagation: () => {},
    });
    await logic.initialize();
    await logic.submitQuery();
    await expect
      .poll(() => logic.state.filteredResults.map(({ id }) => id))
      .toEqual([page]);
    logic.setSelectedReferenceMode("summary");
    logic.handleKeyboardEvent(press("ArrowDown"));

    await (place === "the results"
      ? logic.handleKeyboardEvent(press("Enter"))
      : logic.submitDraftQuery());

    await expect.poll(() => onSelect.mock.calls.length).toBe(1);
    expect(logic.state.selectSummaryState).toBe("success");
  },
  30_000,
);
