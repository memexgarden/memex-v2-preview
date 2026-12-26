import { expect, it, vi } from "vitest";
import { setupLogicTest } from "@/features/core/tests/full-application";
import {
  holdCloudCalls,
  seedOwnNote,
  setupSharedReadApp,
} from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { NoteCardRouteLogic } from "./note-card-route-logic";

/** The page of one note with the real background, storage and entity cache. Only the cloud service gives test answers. */
async function setupNotePage() {
  const app = await setupSharedReadApp();
  const { note } = await seedOwnNote(app);
  const reads = holdCloudCalls(app.cloud, "get-content-entities");
  const { logic } = await setupLogicTest(
    { skipInitialization: true },
    () =>
      new NoteCardRouteLogic({
        noteId: note,
        pageInteractions: app.bgModules.pageInteractions,
        errorHandling: app.bgModules.errorHandling,
        initialInputs: {
          cacheEntities: (entities) =>
            app.globalLogic.addContentEntitiesToCache(entities),
        },
      }),
  );
  const loading = logic.initialize().catch(() => undefined);
  const read = await reads.next();
  const stored = async () => {
    const { rows } = await app.sql.query<Record<string, unknown>>(
      "select * from public.content_entities where id = $1",
      [note],
    );
    return rows;
  };
  const isCached = () => note in app.globalLogic.state.contentEntities;
  return { ...app, logic, loading, read, stored, isCached };
}

it("puts the stored note in the cache", async () => {
  const { logic, loading, read, stored, isCached } = await setupNotePage();
  read.reply.resolve(await stored());
  await loading;
  expect(logic.state).toMatchObject({
    loadState: "success",
    isUnavailable: false,
  });
  expect(isCached()).toBe(true);
});

it("says that a private note is not available", async () => {
  const { logic, loading, read, isCached } = await setupNotePage();
  read.reply.resolve([]);
  await loading;
  expect(logic.state.isUnavailable).toBe(true);
  expect(isCached()).toBe(false);
});

it("shows and reports a failed load", async () => {
  const { logic, loading, read, capturedErrors } = await setupNotePage();
  read.reply.reject(new Error("offline"));
  await loading;
  expect(logic.state.loadState).toBe("error");
  await expect.poll(() => capturedErrors).toHaveLength(1);
});

it.each(["answer", "failure"])(
  "ignores the %s of a read after the page closes",
  async (end) => {
    const { logic, loading, read, stored, isCached, capturedErrors } =
      await setupNotePage();
    const rows = await stored();
    const closing = logic.cleanup();
    if (end === "answer") read.reply.resolve(rows);
    else read.reply.reject(new Error("offline"));
    await Promise.all([loading, closing]);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(isCached()).toBe(false);
    expect(capturedErrors).toEqual([]);
  },
);

it("stops the request for the note when the page closes", async () => {
  const { logic, loading, read } = await setupNotePage();
  expect(read.signal?.aborted).toBe(false);
  await logic.cleanup();
  await loading;
  await vi.waitFor(() => expect(read.signal?.aborted).toBe(true));
});
