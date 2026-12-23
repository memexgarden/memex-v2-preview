import { expect, it } from "vitest";
import { setupLogicTest } from "@/features/core/tests/full-application";
import {
  holdCloudCalls,
  seedOwnNote,
  setupSharedReadApp,
} from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { ReadRouteLogic } from "./read-route-logic";

type Inputs = ConstructorParameters<typeof ReadRouteLogic>[0]["initialInputs"];
const OWN_ENTRY = "user_content_entities";
const settle = () => new Promise((resolve) => setTimeout(resolve, 50));

/** The reader route of a signed-in user with the real background and database. Only the cloud service gives test answers. */
async function setupReader() {
  const app = await setupSharedReadApp();
  const { page } = await seedOwnNote(app);
  const { rows } = await app.sql.query<{ id: string }>(
    "select id from public.user_content_entities where content_id = $1",
    [page],
  );
  const entryId = rows[0].id;
  const shared = holdCloudCalls(app.cloud, "get-shared-resource");
  const opened: string[] = [];
  const imports: PromiseWithResolvers<{ libraryEntryId: string }>[] = [];
  const inputs: Inputs = {
    targetKind: "content",
    targetContentId: entryId,
    targetUrl: undefined,
    targetMode: "notes",
    targetInviteToken: undefined,
    targetSharedResourceId: undefined,
    pageInteractions: app.bgModules.pageInteractions,
    search: app.bgModules.search,
    locationSearch: "",
    navigate: (to: unknown) => void opened.push(String(to)),
  };
  const open = async (target: Partial<Inputs> = {}) => {
    const { logic } = await setupLogicTest(
      {},
      () =>
        new ReadRouteLogic({
          errorHandling: app.bgModules.errorHandling,
          hostQueryParams: [],
          // The import of a web page needs the network.
          loadImportUrlToLibrary: async () => ({
            importUrlToLibrary: () => {
              const run = Promise.withResolvers<{ libraryEntryId: string }>();
              imports.push(run);
              return run.promise;
            },
          }),
          initialInputs: { ...inputs, ...target },
        }),
    );
    return {
      logic,
      change: (next: Partial<Inputs>) =>
        logic.receiveInputs({ ...inputs, ...next }),
    };
  };
  return { ...app, page, entryId, shared, opened, imports, open };
}

it("shows the page of the own library entry without a navigation", async () => {
  const { page, open, opened, shared } = await setupReader();
  const { logic } = await open();
  await expect.poll(() => logic.state.resolution).not.toBeNull();
  await settle();
  expect(logic.state.resolution).toMatchObject({
    kind: "reader",
    contentId: page,
  });
  expect(opened).toEqual([]);
  expect(shared.calls).toEqual([]);
});

it("replaces the content id with the own library entry", async () => {
  const { page, entryId, open, opened } = await setupReader();
  await open({ targetContentId: page });
  await expect.poll(() => opened).toHaveLength(1);
  expect(opened[0]).toContain(entryId);
});

it("starts no later read after the route closes", async () => {
  const { open, paths, holdNext, shared } = await setupReader();
  const read = holdNext(OWN_ENTRY);
  const { logic } = await open();
  await read.reached;
  const before = paths.length;
  await logic.cleanup();
  read.release();
  await settle();
  expect(paths.slice(before)).toEqual([]);
  expect(shared.calls).toEqual([]);
  expect(logic.state.resolution).toBeNull();
});

it("finishes a started shared read, because it records a visit, and starts no later read", async () => {
  const { page, cloud, open, shared } = await setupReader();
  const contents = holdCloudCalls(cloud, "get-content-entities");
  const { logic, change } = await open({
    targetContentId: "entry-1",
    targetInviteToken: "token-1",
  });
  const visit = await shared.next();
  change({});
  await expect.poll(() => logic.state.resolution).not.toBeNull();
  visit.reply.resolve({
    resourceType: "library_entry",
    contentType: "web",
    libraryEntryId: "entry-1",
    contentId: "content-1",
    sharedResourceId: "shared-1",
  });
  await settle();
  expect(visit.input).toEqual({ token: "token-1" });
  expect(contents.calls).toEqual([]);
  expect(logic.state.resolution).toMatchObject({ contentId: page });
});

it("does not show the page of one account to the next account", async () => {
  const { page, second, open, switchTo, holdNext, bgModules, shared } =
    await setupReader();
  const read = holdNext(OWN_ENTRY);
  const { logic, change } = await open();
  await read.reached;
  await switchTo(second);
  // A new session gives the route new modules.
  change({ pageInteractions: new Proxy(bgModules.pageInteractions, {}) });
  const visit = await shared.next();
  read.release();
  await settle();
  expect(logic.state.resolution).toBeNull();
  visit.reply.reject(new Error("Shared resource not found"));
  await expect.poll(() => logic.state.resolution).not.toBeNull();
  expect(logic.state.resolution).not.toMatchObject({ contentId: page });
});

it.each([{ closed: false }, { closed: true }])(
  "reports a failed entry lookup only while the route is open, route closed: $closed",
  async ({ closed }) => {
    const { page, open, opened, holdNext, capturedErrors } =
      await setupReader();
    const { logic } = await open({ targetKind: "externalUrl" });
    const read = holdNext(OWN_ENTRY);
    logic.handleSavedContentEntityId(page);
    await read.reached;
    if (closed) await logic.cleanup();
    read.fail(new Error("offline"));
    if (!closed) await expect.poll(() => capturedErrors).toHaveLength(1);
    await settle();
    expect(capturedErrors).toHaveLength(closed ? 0 : 1);
    expect(opened).toEqual([]);
  },
);

it("finishes an import after the route changes and reports its failure once", async () => {
  const { open, opened, imports, capturedErrors } = await setupReader();
  const target = {
    targetKind: "externalUrl" as const,
    targetUrl: "https://example.com/a",
  };
  const { change } = await open(target);
  await expect.poll(() => imports).toHaveLength(1);
  change({ ...target, targetUrl: "https://example.com/b" });
  await expect.poll(() => imports).toHaveLength(2);
  imports[0].reject(new Error("offline"));
  await expect.poll(() => capturedErrors).toHaveLength(1);
  expect(opened).toEqual([]);
  imports[1].resolve({ libraryEntryId: "entry-b" });
  await expect.poll(() => opened).toHaveLength(1);
  expect(opened[0]).toContain("entry-b");
});
