import { expect, it, vi } from "vitest";
import {
  holdCloudCalls,
  seedOwnNote,
  setupSharedReadApp,
} from "./test-fixtures/shared-read-app";
import { buildAnnotationEntity } from "./test-fixtures/global-ui-harness";

/** A shared note in the database. The server answers each change in the test. */
async function setup() {
  const app = await setupSharedReadApp();
  const { globalLogic, sql } = app;
  const { note } = await seedOwnNote(app);
  globalLogic.addContentEntitiesToCache([
    buildAnnotationEntity(note, "Thinking is not linear"),
  ]);
  const requests = holdCloudCalls<{ isPrivate: boolean }>(
    app.cloud,
    "set-annotation-private",
  );
  return {
    change: (isPrivate: boolean) => globalLogic.setNotePrivate(note, isPrivate),
    /** The server stores the change and confirms it. */
    accept: async (index: number) => {
      const { input, reply } = await requests.next(index);
      await sql.query(
        "update public.content_entities set metadata = metadata || jsonb_build_object('private', $2::boolean) where id = $1",
        [note, input.isPrivate],
      );
      reply.resolve({});
    },
    refuse: async (index: number, message: string) => {
      const { reply } = await requests.next(index);
      reply.reject(new Error(message));
    },
    shownPrivate: () => {
      const shown = globalLogic.state.contentEntities[note];
      return shown?.type === "annotation" && "private" in shown
        ? shown.private === true
        : false;
    },
    storedPrivate: async () => {
      const { rows } = await sql.query<{ private: boolean }>(
        "select coalesce((metadata->>'private')::boolean, false) as private from public.content_entities where id = $1",
        [note],
      );
      return rows[0].private;
    },
    reported: () =>
      app.capturedErrors.flatMap((event) =>
        event.type === "captureError" && event.error instanceof Error
          ? [event.error.message]
          : [],
      ),
  };
}

it("shows a note as shared when a private and a shared change are both refused", async () => {
  const note = await setup();
  const first = note.change(true);
  const second = note.change(false);
  await Promise.all([
    note.refuse(0, "First refused"),
    expect(first).rejects.toThrow("First refused"),
  ]);
  await Promise.all([
    note.refuse(1, "Second refused"),
    expect(second).rejects.toThrow("Second refused"),
  ]);

  expect(await note.storedPrivate()).toBe(false);
  expect(note.shownPrivate()).toBe(false);
  await vi.waitFor(() =>
    expect(note.reported()).toEqual(["First refused", "Second refused"]),
  );
});

it("keeps the newest privacy choice when an older change is refused", async () => {
  const note = await setup();
  const first = note.change(true);
  const second = note.change(false);
  const third = note.change(true);
  await Promise.all([
    note.refuse(0, "First refused"),
    expect(first).rejects.toThrow("First refused"),
  ]);
  expect(note.shownPrivate()).toBe(true);
  await note.accept(1);
  await second;
  await note.accept(2);
  await third;

  expect(await note.storedPrivate()).toBe(true);
  expect(note.shownPrivate()).toBe(true);
});

it("shows the last privacy that the server accepted after a refusal", async () => {
  const note = await setup();
  const first = note.change(true);
  const second = note.change(false);
  await note.accept(0);
  await first;
  await Promise.all([
    note.refuse(1, "Second refused"),
    expect(second).rejects.toThrow("Second refused"),
  ]);

  expect(await note.storedPrivate()).toBe(true);
  expect(note.shownPrivate()).toBe(true);
  await vi.waitFor(() => expect(note.reported()).toEqual(["Second refused"]));
});
