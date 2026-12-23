import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createPicker,
  dragEvent,
  installFakeWindow,
  tag,
} from "./test-tag-picker-logic";

vi.mock("@app/common/features/core/utils/generate-uuid", () => ({
  generateUUID: () => "new-uuid",
}));

function deferred<Value>() {
  let resolve!: (value: Value) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<Value>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const ROW_HEIGHT = 40;

/** A picker on a touch device in mobile edit mode, with a list of three rows of 40 px each. */
async function createMobilePicker() {
  const picker = createPicker({ fullscreen: true });
  picker.deps.globalLogic.state.deviceInfo.shouldUseHoverInteractions = false;
  await picker.logic.initialize();
  picker.logic.setMobileEditMode(true);
  const nodes = picker.logic.getVisibleNodes();
  const rows = nodes.map((node, index) => ({
    dataset: { tagPickerRowId: node.rowId },
    getBoundingClientRect: () => ({
      top: index * ROW_HEIGHT,
      bottom: (index + 1) * ROW_HEIGHT,
      left: 0,
      right: 200,
      height: ROW_HEIGHT,
    }),
  }));
  picker.logic.setTagListElement({
    querySelectorAll: () => rows,
    getBoundingClientRect: () => ({
      top: 0,
      bottom: rows.length * ROW_HEIGHT,
    }),
  } as never);
  const handle = {
    setPointerCapture: vi.fn(),
    hasPointerCapture: () => false,
    releasePointerCapture: vi.fn(),
  };
  const pointer = (y: number, currentTarget?: unknown) =>
    ({
      button: 0,
      pointerId: 1,
      clientX: 40,
      clientY: y,
      shiftKey: false,
      preventDefault: vi.fn(),
      stopPropagation: vi.fn(),
      currentTarget,
    }) as never;
  const startReorder = (index: number) =>
    picker.logic.startMobileReorder(
      { rowId: nodes[index].rowId } as never,
      pointer(index * ROW_HEIGHT + 20, handle),
    );
  return { ...picker, nodes, pointer, startReorder };
}

describe("TagPickerLogic lifecycle", () => {
  let fakeWindow: ReturnType<typeof installFakeWindow>;

  beforeEach(() => {
    fakeWindow = installFakeWindow();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("removes the Shift-key listeners each time that a drag ends", async () => {
    const { logic } = createPicker();
    await logic.initialize();
    const [nodeA] = logic.getVisibleNodes();

    for (let drag = 0; drag < 3; drag += 1) {
      logic.handleDragStart(nodeA);
      expect(fakeWindow.count("keydown")).toBe(1);
      logic.handleDragEnd();
      expect(fakeWindow.count("keydown")).toBe(0);
      expect(fakeWindow.count("keyup")).toBe(0);
    }

    logic.handleDragStart(nodeA);
    logic.handleDragStart(nodeA);
    logic.handleDragStart(nodeA);
    expect(fakeWindow.count("keydown")).toBe(1);
    await logic.cleanup();
    expect(fakeWindow.count("keydown")).toBe(0);
    expect(fakeWindow.count("keyup")).toBe(0);
  });

  it("drops a tag that a touch reorder moves onto another row", async () => {
    const { logic, tags, nodes, pointer, startReorder } =
      await createMobilePicker();

    startReorder(0);
    expect(logic.state.draggedItem?.id).toBe("a");
    expect(fakeWindow.count("pointermove")).toBe(1);
    fakeWindow.fire("pointermove", pointer(ROW_HEIGHT + 5));
    expect(logic.state.dropTargetRowId).toBe(nodes[1].rowId);
    fakeWindow.fire("pointerup", pointer(ROW_HEIGHT + 5));

    await vi.waitFor(() =>
      expect(tags.moveTagOrFolder).toHaveBeenCalledWith(
        expect.objectContaining({ itemId: "a", isMove: true }),
      ),
    );
    expect(logic.state.draggedItem).toBeUndefined();
    for (const name of ["pointermove", "pointerup", "pointercancel"]) {
      expect(fakeWindow.count(name)).toBe(0);
    }
  });

  it("removes the pointer listeners each time that a touch reorder is cancelled", async () => {
    const { logic, tags, pointer, startReorder } = await createMobilePicker();

    for (let reorder = 0; reorder < 3; reorder += 1) {
      startReorder(0);
      fakeWindow.fire("pointermove", pointer(ROW_HEIGHT + 5));
      fakeWindow.fire("pointercancel", pointer(ROW_HEIGHT + 5));
      expect(logic.state.draggedItem).toBeUndefined();
      for (const name of ["pointermove", "pointerup", "pointercancel"]) {
        expect(fakeWindow.count(name)).toBe(0);
      }
    }
    expect(tags.moveTagOrFolder).not.toHaveBeenCalled();
  });

  it("ends a touch reorder when the picker closes during the drag", async () => {
    const { logic, tags, pointer, startReorder } = await createMobilePicker();

    startReorder(0);
    fakeWindow.fire("pointermove", pointer(ROW_HEIGHT + 5));
    await logic.cleanup();

    for (const name of [
      "pointermove",
      "pointerup",
      "pointercancel",
      "keydown",
      "keyup",
    ]) {
      expect(fakeWindow.count(name)).toBe(0);
    }
    fakeWindow.fire("pointerup", pointer(ROW_HEIGHT + 5));
    expect(tags.moveTagOrFolder).not.toHaveBeenCalled();
  });

  it("finishes a tag write that fails after close and reconciles the cache", async () => {
    const { logic, tags, deps } = createPicker({ contentIds: ["page-1"] });
    const write = deferred<undefined>();
    tags.persistTagForContentEntity.mockReturnValue(write.promise);
    await logic.initialize();

    const selection = logic.selectTagIds(["a"]);
    await vi.waitFor(() =>
      expect(tags.persistTagForContentEntity).toHaveBeenCalledTimes(1),
    );
    await logic.cleanup();
    write.reject(new Error("offline"));
    await selection;

    expect(
      deps.bgModules.pageInteractions.getTagsForContentIds,
    ).toHaveBeenCalledWith({ contentIds: ["page-1"] });
    expect(
      deps.globalLogic.reconcileContentEntityTagCache,
    ).toHaveBeenCalledTimes(1);
    expect(deps.services.logger.warn).toHaveBeenCalledWith(
      "Tag assignment failed, reconciling...",
      expect.anything(),
    );
  });

  it("shows the favourite removal error although the picker closed", async () => {
    const { logic, tags, events } = createPicker();
    const removal = deferred<undefined>();
    tags.removeFolderMember.mockReturnValue(removal.promise);
    await logic.initialize();
    const [nodeA] = logic.getVisibleNodes();

    logic.runResourcePickerRowMenuAction(
      { rowId: nodeA.rowId, id: "a", type: "tag", title: "Alpha" } as never,
      { id: "remove-from-favourites" } as never,
    );
    await vi.waitFor(() =>
      expect(tags.removeFolderMember).toHaveBeenCalledTimes(1),
    );
    await logic.cleanup();
    removal.reject(new Error("offline"));

    await vi.waitFor(() =>
      expect(events.emitDetached).toHaveBeenCalledWith({
        type: "showError",
        errorCategory: "red",
        message: "Could not remove the item from favourites.",
      }),
    );
  });

  it("keeps the search module as the receiver when it lists the views", async () => {
    const { logic, deps } = createPicker({ showListModeToggle: true });
    const search = {
      views: [{ id: "view-1" }],
      async listViews() {
        return { views: this.views, tagEntities: [] };
      },
    };
    Object.assign(deps.bgModules, { search });

    await logic.initialize();

    await vi.waitFor(() => expect(logic.state.viewLoadState).toBe("success"));
    expect(logic.state.views).toEqual(search.views);
  });

  it("searches the server again after the picker restarts", async () => {
    vi.useFakeTimers();
    const { logic, tags } = createPicker({ libraryResources: undefined });
    await logic.initialize();
    await logic.cleanup();
    await logic.initialize();
    tags.searchUserTags.mockClear();

    logic.setQuery("serv");
    await vi.advanceTimersByTimeAsync(200);

    expect(tags.searchUserTags).toHaveBeenCalledTimes(1);
    expect(logic.state.serverTagIds).toEqual(["s1"]);
    expect(logic.state.serverTagsLoadState).toBe("success");
  });

  it("does not show a pending search page from the previous account", async () => {
    vi.useFakeTimers();
    const { logic, tags, deps } = createPicker({ libraryResources: undefined });
    await logic.initialize();
    const old = deferred<Awaited<ReturnType<typeof tags.searchUserTags>>>();
    tags.searchUserTags.mockReturnValueOnce(old.promise);
    logic.setQuery("old");
    await vi.advanceTimersByTimeAsync(200);
    deps.globalLogic.state.user = { id: "user-2" };
    old.resolve({ tags: [tag("old", "Old account")], hasMore: true });
    await vi.advanceTimersByTimeAsync(0);
    expect(logic.state.serverTagIds).not.toContain("old");
    expect(logic.state.serverTagsHasMore).toBe(false);
    expect(logic.state.serverTagsLoadState).toBe("success");
  });

  it("discards failures during the next query's debounce", async () => {
    vi.useFakeTimers();
    const { logic, tags, deps } = createPicker({ libraryResources: undefined });
    await logic.initialize();
    const old = deferred<Awaited<ReturnType<typeof tags.searchUserTags>>>();
    tags.searchUserTags.mockReturnValueOnce(old.promise);

    logic.setQuery("a");
    await vi.advanceTimersByTimeAsync(200);
    logic.setQuery("ab");
    old.reject(new Error("Old search failed"));
    await vi.advanceTimersByTimeAsync(200);

    expect(logic.state.serverTagsLoadState).toBe("success");
    expect(
      deps.bgModules.errorHandling.events.emitDetached,
    ).not.toHaveBeenCalled();
  });

  it("ignores a server search result that a newer search replaced", async () => {
    vi.useFakeTimers();
    const { logic, tags } = createPicker({ libraryResources: undefined });
    await logic.initialize();
    const searches: Array<
      ReturnType<
        typeof deferred<{ tags: ReturnType<typeof tag>[]; hasMore: boolean }>
      >
    > = [];
    tags.searchUserTags.mockImplementation(() => {
      const search = deferred<{
        tags: ReturnType<typeof tag>[];
        hasMore: boolean;
      }>();
      searches.push(search);
      return search.promise;
    });

    logic.setQuery("a");
    await vi.advanceTimersByTimeAsync(200);
    logic.setQuery("ab");
    await vi.advanceTimersByTimeAsync(200);
    expect(searches).toHaveLength(2);
    searches[1].resolve({ tags: [tag("s2", "newer")], hasMore: false });
    await vi.advanceTimersByTimeAsync(0);
    searches[0].resolve({ tags: [tag("s1", "older")], hasMore: true });
    await vi.advanceTimersByTimeAsync(0);

    expect(logic.state.serverTagIds).toEqual(["s2"]);
    expect(logic.state.serverTagsHasMore).toBe(false);
  });

  it("clears the search timer and the folder auto-open timer on cleanup", async () => {
    vi.useFakeTimers();
    const { logic } = createPicker({ libraryResources: undefined });
    await logic.initialize();
    expect(vi.getTimerCount()).toBe(0);

    logic.setQuery("serv");
    expect(vi.getTimerCount()).toBe(1);
    await logic.cleanup();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("clears the folder auto-open timer when the picker closes during a drag", async () => {
    vi.useFakeTimers();
    const { logic } = createPicker();
    await logic.initialize();
    const [nodeA, , folder] = logic.getVisibleNodes();

    logic.handleDragStart(nodeA);
    logic.handleDragOver(folder.rowId, dragEvent({ y: 20 }));
    expect(vi.getTimerCount()).toBe(1);
    await logic.cleanup();
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(1000);

    expect(logic.state.expandedFolders).toEqual({});
  });

  it("creates a tag after close without changing the state or calling the inputs", async () => {
    const onFavoriteAddComplete = vi.fn();
    const onQueryChange = vi.fn();
    const { logic, tags } = createPicker({
      onFavoriteAddComplete,
      onQueryChange,
    });
    await logic.initialize();
    logic.setQuery("Fre");
    await logic.cleanup();
    const stateBefore = logic.state;
    onQueryChange.mockClear();

    await logic.createTagByName("Fresh", "tag", { addToFavoritesList: true });

    expect(tags.createTagOrFolder).toHaveBeenCalledTimes(1);
    expect(logic.state).toEqual(stateBefore);
    expect(onFavoriteAddComplete).not.toHaveBeenCalled();
    expect(onQueryChange).not.toHaveBeenCalled();
  });
});
