import { expect, it } from "vitest";
import { runOnTestServer } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { setupNotesList } from "./test-notes-list-app";

runOnTestServer();

/** The page opens from one of the two sources that another user shares. */
async function setup() {
  const opened: string = crypto.randomUUID();
  const other: string = crypto.randomUUID();
  const app = await setupNotesList({
    sourceContext: { sharedResourceId: opened },
  });
  await app.sql.query(
    `with resource as (
       insert into public.shared_resources
         (id, owner_user_id, resource_type, resource_id, external_id, access_mode)
       values ($1, $3, 'library_entry', $4, $5, 'granted'),
              ($2, $3, 'library_entry', $4, $5, 'granted') returning id
     )
     insert into public.shared_resource_grants(shared_resource_id, grantee_user_id)
     select id, $6 from resource`,
    [
      opened,
      other,
      app.secondUser.id,
      app.page,
      app.externalId,
      app.firstUser.id,
    ],
  );
  const { logic, holdNext } = app;
  const read = holdNext("get_current_user_page_annotations_grouped");
  const opening = logic.initialize();
  await read.reached;
  expect(logic.state.selectedSource).toEqual({
    type: "sharedResource",
    sharedResourceId: opened,
  });
  return {
    ...app,
    opened,
    other,
    /** The reader chooses while the first read of the notes still runs. */
    chooseBeforeNotesArrive: async (choose: () => Promise<void>) => {
      const chosen = choose();
      read.release();
      await Promise.all([opening, chosen]);
    },
    sourceIds: () =>
      logic.state.sharedNoteSources
        .map(({ sharedResourceId }) => sharedResourceId)
        .toSorted(),
  };
}

it("keeps my notes that the reader chose before the notes arrive", async () => {
  const app = await setup();
  const { logic, opened, other, note, noteIds, sourceIds } = app;

  await app.chooseBeforeNotesArrive(() => logic.selectMyNotes());

  expect(logic.state.notesLoadState).toBe("success");
  expect(sourceIds()).toEqual([opened, other].toSorted());
  expect(noteIds()).toEqual([note]);
  expect(logic.state.selectedSource).toEqual({ type: "my" });
});

it("keeps another shared source that the reader chose before the notes arrive", async () => {
  const app = await setup();
  const { logic, opened, other, sourceIds } = app;

  await app.chooseBeforeNotesArrive(() => logic.selectSharedNoteSource(other));

  expect(logic.state.selectedSharedSourceNotesLoadState).toBe("success");
  expect(sourceIds()).toEqual([opened, other].toSorted());
  expect(logic.state.selectedSource).toEqual({
    type: "sharedResource",
    sharedResourceId: other,
  });
});
