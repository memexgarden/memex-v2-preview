// @vitest-environment happy-dom
// @vitest-environment-options { "url": "https://memex.garden/dashboard" }
import { describe, expect, it, vi } from "vitest";
import type { ExtUIEvent } from "@/features/core/live/ui/types";
import { RedditButtonLogic } from "./reddit-button-logic";

const PERMALINK = "/r/books/comments/1abcde/what_are_you_reading/";
const ENTITY = { id: "reddit-1", type: "reddit" };

function createLogic() {
  const emitted: ExtUIEvent[] = [];
  const pageInteractions = {
    getContentInfoByExternalId: vi.fn(async () => ({ page: null })),
    createPageFromData: vi.fn(async (): Promise<unknown> => ENTITY),
  };
  const captureError = vi.fn();
  const addContentEntitiesToCache = vi.fn();
  const logic = new RedditButtonLogic({
    services: {},
    storage: {},
    globalLogic: { addContentEntitiesToCache, state: { user: null } },
    bgModules: {
      pageInteractions,
      errorHandling: { events: { emitDetached: captureError } },
    },
    initialInputs: {
      permalink: PERMALINK,
      events: { emitDetached: (event: ExtUIEvent) => emitted.push(event) },
    },
  } as never);
  const saveStatuses = () =>
    emitted.flatMap((event) =>
      event.type === "showSaveNotification" ? [event.status] : [],
    );
  const opensSidebar = () =>
    emitted.some((event) => event.type === "sidebarOpen");
  return {
    logic,
    pageInteractions,
    captureError,
    addContentEntitiesToCache,
    saveStatuses,
    opensSidebar,
  };
}

describe("RedditButtonLogic save", () => {
  it("saves the post and opens the sidebar on a Memex page", async () => {
    const setup = createLogic();
    await setup.logic.initialize();
    await setup.logic.savePostViaInteraction();

    expect(setup.saveStatuses()).toEqual(["saving", "success"]);
    expect(setup.opensSidebar()).toBe(true);
    await setup.logic.cleanup();
  });

  it("finishes the save after the button leaves the page but opens no sidebar", async () => {
    const setup = createLogic();
    const read = Promise.withResolvers<{ page: null }>();
    setup.pageInteractions.getContentInfoByExternalId.mockReturnValueOnce(
      read.promise,
    );
    await setup.logic.initialize();
    const save = setup.logic.savePostViaInteraction();

    await setup.logic.cleanup();
    read.resolve({ page: null });
    await save;

    expect(setup.pageInteractions.createPageFromData).toHaveBeenCalledTimes(1);
    expect(setup.addContentEntitiesToCache).toHaveBeenCalledWith([ENTITY]);
    expect(setup.saveStatuses()).toEqual(["saving", "success"]);
    expect(setup.opensSidebar()).toBe(false);
  });

  it("reports a save that failed after the button left the page", async () => {
    const setup = createLogic();
    const write = Promise.withResolvers<unknown>();
    setup.pageInteractions.createPageFromData.mockReturnValueOnce(
      write.promise,
    );
    await setup.logic.initialize();
    const save = setup.logic.savePostViaInteraction();
    await vi.waitFor(() =>
      expect(setup.pageInteractions.createPageFromData).toHaveBeenCalled(),
    );

    await setup.logic.cleanup();
    write.reject(new Error("offline"));
    await save;

    expect(setup.captureError).toHaveBeenCalledTimes(1);
    expect(setup.saveStatuses()).toEqual(["saving", "error"]);
  });
});
