import { describe, expect, it, onTestFinished, vi } from "vitest";
import { ReadRouteLogic } from "./read-route-logic";

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

/** Background modules of one account, or of a visitor. Each call waits for the test. */
function createModules() {
  const calls: {
    name: string;
    input: unknown;
    signal?: AbortSignal;
    reply: PromiseWithResolvers<unknown>;
  }[] = [];
  const read =
    (name: string) => (input: unknown, options?: { signal?: AbortSignal }) => {
      const reply = Promise.withResolvers<unknown>();
      calls.push({ name, input, signal: options?.signal, reply });
      return reply.promise;
    };
  return {
    calls,
    names: () => calls.map(({ name }) => name),
    async next(name: string) {
      await vi.waitFor(() => expect(calls.at(-1)?.name).toBe(name));
      return calls.at(-1)!;
    },
    pageInteractions: {
      getCurrentUserContentIdForLibraryEntryId: read("ownContentId"),
      getCurrentUserLibraryEntryIdForContentId: read("ownEntryId"),
      getContentEntities: read("entities"),
      getReferencedContentForContentId: read("references"),
    },
    search: {
      getSharedResource: read("sharedResource"),
      listSharedNoteSourcesForContent: read("noteSources"),
    },
  };
}
type Modules = ReturnType<typeof createModules>;

async function openRoute(
  modules: Modules,
  target: Record<string, unknown> = { targetContentId: "entry-1" },
  importUrlToLibrary = vi.fn(),
) {
  const navigate = vi.fn();
  const captureError = vi.fn();
  const inputs = (using: Modules, route: Record<string, unknown>) => ({
    targetKind: "content",
    targetMode: "notes",
    locationSearch: "",
    pageInteractions: using.pageInteractions,
    search: using.search,
    navigate,
    ...route,
  });
  const logic = new ReadRouteLogic({
    errorHandling: { events: { emitDetached: captureError } },
    hostQueryParams: [],
    loadImportUrlToLibrary: async () => ({ importUrlToLibrary }),
    initialInputs: inputs(modules, target),
  } as never);
  onTestFinished(() => logic.cleanup());
  await logic.initialize();
  return {
    logic,
    navigate,
    captureError,
    change: (using: Modules, route: Record<string, unknown>) =>
      logic.receiveInputs(inputs(using, route) as never),
  };
}

describe("ReadRouteLogic", () => {
  it("shows the content and replaces the route id with the own entry", async () => {
    const modules = createModules();
    const { logic, navigate } = await openRoute(modules);
    (await modules.next("ownContentId")).reply.resolve("content-1");
    (await modules.next("entities")).reply.resolve([
      { id: "content-1", type: "web" },
    ]);
    (await modules.next("ownEntryId")).reply.resolve("entry-2");
    await vi.waitFor(() => expect(navigate).toHaveBeenCalledOnce());

    expect(logic.state.resolution).toMatchObject({ contentId: "content-1" });
    expect(navigate.mock.calls[0][0]).toContain("entry-2");
  });

  it.each(["ownContentId", "entities"])(
    "starts no later read when the route closes during the %s read",
    async (name) => {
      const modules = createModules();
      const { logic } = await openRoute(modules);
      if (name === "entities") {
        (await modules.next("ownContentId")).reply.resolve("content-1");
      }
      const open = await modules.next(name);
      const before = modules.names();
      await logic.cleanup();
      open.reply.resolve(name === "entities" ? [] : null);
      await settle();

      expect(modules.names()).toEqual(before);
    },
  );

  it("lets a shared read finish, because it records a visit, and starts no later read", async () => {
    const modules = createModules();
    const { change } = await openRoute(modules, {
      targetContentId: "entry-1",
      targetInviteToken: "token-1",
    });
    const shared = await modules.next("sharedResource");
    const next = createModules();
    change(next, { targetContentId: "entry-9" });
    shared.reply.resolve({
      resourceType: "library_entry",
      contentType: "web",
      libraryEntryId: "entry-1",
      contentId: "content-1",
      sharedResourceId: "shared-1",
    });
    await settle();

    expect(shared.signal).toBeUndefined();
    expect(modules.names()).toEqual(["sharedResource"]);
    expect(next.names()).toEqual(["ownContentId"]);
  });

  it("cancels the reads of the visitor when an account signs in", async () => {
    const visitor = createModules();
    const { logic, change } = await openRoute(visitor);
    (await visitor.next("ownContentId")).reply.resolve("content-1");
    const visitorRead = await visitor.next("entities");
    const account = createModules();
    change(account, { targetContentId: "entry-1" });
    expect(visitorRead.signal?.aborted).toBe(true);

    (await account.next("ownContentId")).reply.resolve("content-2");
    (await account.next("entities")).reply.resolve([
      { id: "content-2", type: "web" },
    ]);
    await account.next("ownEntryId");
    visitorRead.reply.resolve([{ id: "content-1", type: "web" }]);
    await settle();

    expect(logic.state.resolution).toMatchObject({ contentId: "content-2" });
    expect(visitor.names()).toEqual(["ownContentId", "entities"]);
  });

  it("opens the reader when the target cannot be resolved", async () => {
    const modules = createModules();
    const { logic } = await openRoute(modules);
    (await modules.next("ownContentId")).reply.reject(new Error("offline"));
    await modules.next("ownEntryId");

    expect(logic.state.resolution).toMatchObject({ contentId: "entry-1" });
  });

  it.each([{ closed: false }, { closed: true }])(
    "reports a failed entry lookup only while the route is open, route closed: $closed",
    async ({ closed }) => {
      const modules = createModules();
      const { logic, captureError, navigate } = await openRoute(modules, {
        targetKind: "externalUrl",
      });
      logic.handleSavedContentEntityId("content-1");
      const lookup = await modules.next("ownEntryId");
      if (closed) await logic.cleanup();
      const error = new Error("offline");
      lookup.reply.reject(error);
      await settle();

      expect(captureError.mock.calls).toEqual(
        closed
          ? []
          : [[expect.objectContaining({ type: "captureError", error })]],
      );
      expect(navigate).not.toHaveBeenCalled();
    },
  );

  it("finishes an import after the route changes and reports its failure once", async () => {
    const modules = createModules();
    const target = { targetKind: "externalUrl", targetUrl: "https://a.test/" };
    const older = Promise.withResolvers<never>();
    const newer = Promise.withResolvers<{ libraryEntryId: string }>();
    const importUrl = vi
      .fn()
      .mockReturnValueOnce(older.promise)
      .mockReturnValueOnce(newer.promise);
    const route = await openRoute(modules, target, importUrl);
    await vi.waitFor(() => expect(importUrl).toHaveBeenCalledOnce());
    route.change(modules, { ...target, targetUrl: "https://b.test/" });
    older.reject(new Error("offline"));
    await vi.waitFor(() => expect(route.captureError).toHaveBeenCalledOnce());
    expect(route.navigate).not.toHaveBeenCalled();

    newer.resolve({ libraryEntryId: "entry-b" });
    await vi.waitFor(() => expect(route.navigate).toHaveBeenCalledOnce());
    expect(route.navigate.mock.calls[0][0]).toContain("entry-b");
  });
});
