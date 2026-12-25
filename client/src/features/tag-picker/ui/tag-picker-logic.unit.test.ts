import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createPicker,
  dragEvent,
  installFakeWindow,
  ROOT,
  tag,
} from "./test-tag-picker-logic";

vi.mock("@app/common/features/core/utils/generate-uuid", () => ({
  generateUUID: () => "new-uuid",
}));

describe("TagPickerLogic", () => {
  let fakeWindow: ReturnType<typeof installFakeWindow>;

  beforeEach(() => {
    fakeWindow = installFakeWindow();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("lists the tags of the root folder and the folder row", async () => {
    const { logic } = createPicker();
    await logic.initialize();

    expect(
      logic.getVisibleNodes().map((node) => [node.type, node.id, node.depth]),
    ).toEqual([
      ["tag", "a", 0],
      ["tag", "b", 0],
      ["folder", "f1", 0],
    ]);
    expect(logic.state.loadState).toBe("success");
  });

  it("filters rows by the query, reports it and focuses the first match", async () => {
    const onQueryChange = vi.fn();
    const { logic } = createPicker({ onQueryChange });
    await logic.initialize();

    logic.setQuery("gam");

    expect(logic.state.query).toBe("gam");
    expect(logic.state.searchText).toBe("gam");
    expect(onQueryChange).toHaveBeenLastCalledWith("gam");
    expect(logic.getVisibleNodes().map((node) => node.id)).toContain("c");
    expect(logic.state.focusedRowId).toBe(
      logic.getVisibleNodes().find((node) => node.id === "c")?.rowId,
    );
  });

  it("toggles folder expansion and shows the folder members", async () => {
    const { logic } = createPicker();
    await logic.initialize();

    logic.toggleFolderExpansion("f1");
    expect(logic.state.expandedFolders).toEqual({ f1: true });
    expect(logic.getVisibleNodes().map((node) => node.id)).toEqual([
      "a",
      "b",
      "f1",
      "c",
    ]);
    logic.toggleFolderExpansion("f1");
    expect(logic.state.expandedFolders).toEqual({});
  });

  it("opens and closes the add menu and reports the pinned state", async () => {
    const onFavoriteAddPinnedChange = vi.fn();
    const { logic } = createPicker({ onFavoriteAddPinnedChange });
    await logic.initialize();
    const target = {} as HTMLElement;

    logic.openFavoriteAddMenu(target);
    expect(onFavoriteAddPinnedChange).toHaveBeenLastCalledWith(true);
    logic.closeFavoriteAddMenu();
    expect(onFavoriteAddPinnedChange).toHaveBeenLastCalledWith(false);
  });

  it("saves the list mode through the background module", async () => {
    const { logic, bgTagPicker } = createPicker({ showListModeToggle: true });
    await logic.initialize();

    logic.selectListMode("lastUsed");

    expect(logic.state.listMode).toBe("lastUsed");
    await vi.waitFor(() =>
      expect(bgTagPicker.setListMode).toHaveBeenCalledWith({
        listMode: "lastUsed",
      }),
    );
  });

  it("moves a dragged tag before the row that it is dropped on", async () => {
    const { logic, tags } = createPicker();
    await logic.initialize();
    const [nodeA, nodeB] = logic.getVisibleNodes();

    logic.handleDragStart(nodeA);
    expect(logic.state.draggedItem).toEqual({
      id: "a",
      name: "Alpha",
      parent_id: ROOT,
      type: "tag",
    });
    expect(fakeWindow.count("keydown")).toBe(1);

    logic.handleDragOver(nodeB.rowId, dragEvent({ y: 5 }));
    expect(logic.state.dropTargetRowId).toBe(nodeB.rowId);
    expect(logic.state.dropPosition).toBe("before");
    expect(logic.state.dropDepth).toBe(0);

    await logic.handleDrop(nodeB.rowId);

    expect(tags.moveTagOrFolder).toHaveBeenCalledTimes(1);
    expect(tags.moveTagOrFolder.mock.calls[0]).toMatchObject([
      {
        itemId: "a",
        newparent_id: ROOT,
        oldparent_id: ROOT,
        itemType: "tag",
        isMove: true,
      },
    ]);
    expect(
      (
        tags.moveTagOrFolder.mock.calls[0] as unknown as [
          { newPosition: number },
        ]
      )[0].newPosition,
    ).toBeLessThan(2000);
    expect(logic.state.draggedItem).toBeUndefined();
    expect(logic.state.dropTargetRowId).toBeUndefined();
    expect(fakeWindow.count("keydown")).toBe(0);
  });

  it("drops a dragged tag into a folder row", async () => {
    const { logic, tags } = createPicker();
    await logic.initialize();
    const [nodeA, , folder] = logic.getVisibleNodes();

    logic.handleDragStart(nodeA);
    logic.handleDragOver(folder.rowId, dragEvent({ y: 20 }));
    expect(logic.state.dropPosition).toBe("inside");
    expect(logic.state.dropDepth).toBe(1);
    await logic.handleDrop(folder.rowId);

    expect(tags.moveTagOrFolder).toHaveBeenCalledWith(
      expect.objectContaining({ itemId: "a", newparent_id: "f1" }),
    );
  });

  it("adds a tag at the end of the open folder above the row that it is dropped on", async () => {
    const root = {
      id: ROOT,
      name: "root",
      parent_id: undefined,
      members: [
        { id: "a", type: "tag" as const, position: 1000 },
        { id: "f1", type: "folder" as const, position: 2000 },
        { id: "b", type: "tag" as const, position: 3000 },
      ],
    };
    const folder = {
      id: "f1",
      name: "Folder",
      parent_id: ROOT,
      members: [{ id: "c", type: "tag" as const, position: 1000 }],
    };
    const { logic, tags } = createPicker({
      libraryResources: {
        views: [],
        tags: [tag("a", "Alpha"), tag("b", "Beta"), tag("c", "Gamma")],
        tagFolders: [root, folder],
      },
    });
    await logic.initialize();
    logic.toggleFolderExpansion("f1");
    const nodes = logic.getVisibleNodes();
    expect(nodes.map((node) => node.id)).toEqual(["a", "f1", "c", "b"]);

    logic.handleDragStart(nodes[0]);
    logic.handleDragOver(nodes[3].rowId, dragEvent({ y: 2, x: 27 }));
    expect(logic.state).toMatchObject({ dropPosition: "before", dropDepth: 1 });
    await logic.handleDrop(nodes[3].rowId);

    const [[move]] = tags.moveTagOrFolder.mock.calls as unknown as [
      [{ newPosition: number }],
    ];
    expect(move).toMatchObject({ itemId: "a", newparent_id: "f1" });
    expect(move.newPosition).toBeGreaterThan(1000);
  });

  it("clears the drop target on drag leave and end", async () => {
    const { logic } = createPicker();
    await logic.initialize();
    const [nodeA, nodeB] = logic.getVisibleNodes();

    logic.handleDragStart(nodeA);
    logic.handleDragOver(nodeB.rowId, dragEvent({ y: 30, shiftKey: true }));
    expect(logic.state.isCopying).toBe(true);
    logic.handleDragLeave();
    expect(logic.state.dropTargetRowId).toBeUndefined();
    logic.handleDragEnd();
    expect(logic.state.draggedItem).toBeUndefined();
    expect(logic.state.isCopying).toBe(false);
  });

  it("creates a tag by name and selects it", async () => {
    const onSelect = vi.fn();
    const { logic, tags } = createPicker({
      onSelect,
      displayContext: "editor",
    });
    await logic.initialize();

    await logic.createTagByName("  Fresh ");

    expect(tags.createTagOrFolder).toHaveBeenCalledWith({
      id: "new-uuid",
      name: "Fresh",
      type: "tag",
      parent_id: ROOT,
      position: expect.any(Number),
      addToFolder: false,
    });
    expect(onSelect).toHaveBeenCalledWith(
      expect.objectContaining({ id: "new-uuid", name: "Fresh" }),
    );
    expect(logic.state.query).toBe("");
  });

  it("assigns a tag to the content and remembers it as recent", async () => {
    const { logic, tags, bgTagPicker } = createPicker({
      contentIds: ["page-1"],
    });
    await logic.initialize();

    await logic.selectTagIds(["a", "a", "b"]);

    expect(tags.applyTagToContentEntityCache).toHaveBeenCalledTimes(2);
    expect(tags.persistTagForContentEntity.mock.calls).toEqual([
      [{ tagId: "a", contentId: "page-1" }],
      [{ tagId: "b", contentId: "page-1" }],
    ]);
    expect(logic.state.recentTagIds).toEqual(["b", "a"]);
    expect(logic.state.frozenListOrder).not.toBeNull();
    await vi.waitFor(() =>
      expect(bgTagPicker.setRecentTagIds).toHaveBeenCalledWith({
        tagIds: ["b", "a"],
      }),
    );
  });

  it("renames a tag after the edit is confirmed", async () => {
    const { logic, tags } = createPicker();
    await logic.initialize();
    const [nodeA] = logic.getVisibleNodes();

    logic.setEditingTag(nodeA);
    logic.setEditingTagName("Alpha 2");
    await logic.confirmRename();

    expect(tags.renameTagOrFolder).toHaveBeenCalledWith({
      id: "a",
      name: "Alpha 2",
      type: "tag",
    });
    expect(logic.state.editingTagId).toBeUndefined();
  });

  it("deletes the pending item after the confirmation", async () => {
    const { logic, tags } = createPicker();
    await logic.initialize();

    logic.requestDeleteItem({ id: "a", name: "Alpha", type: "tag" });
    expect(logic.state.pendingDeleteItem).toEqual({
      id: "a",
      name: "Alpha",
      type: "tag",
    });
    await logic.confirmPendingDeleteItem();

    expect(tags.deleteTagOrFolder).toHaveBeenCalledWith({
      id: "a",
      type: "tag",
    });
    expect(logic.state.pendingDeleteItem).toBeUndefined();
  });

  it("creates a folder entry in place and confirms it", async () => {
    const { logic, tags } = createPicker();
    await logic.initialize();

    logic.initiateChildCreation("f1", "tag");
    expect(logic.state.editingTagId).toBe("new-entry");
    logic.setNewEntryName("Inner");
    await logic.confirmNewEntry();

    expect(tags.createTagOrFolder).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "new-uuid",
        name: "Inner",
        type: "tag",
        parent_id: "f1",
      }),
    );
    expect(logic.state.creatingInFolderId).toBeUndefined();
  });

  it("moves the focus with the arrow keys and closes on Escape", async () => {
    const onEscape = vi.fn();
    const onNavigate = vi.fn();
    const { logic } = createPicker({ onEscape, onNavigate });
    await logic.initialize();
    const key = (name: string) =>
      ({
        key: name,
        stopPropagation: vi.fn(),
        preventDefault: vi.fn(),
      }) as never;

    logic.setFocusedRowId(logic.getVisibleNodes()[0].rowId);
    expect(logic.handleKeyboardEvent(key("ArrowDown"))).toBe(true);
    expect(logic.state.focusedRowId).toBe(logic.getVisibleNodes()[1].rowId);
    expect(onNavigate).toHaveBeenCalledWith("ArrowDown");
    expect(logic.handleKeyboardEvent(key("Escape"))).toBe(true);
    expect(onEscape).toHaveBeenCalledTimes(1);
  });

  it("searches the server after the debounce when the source is not static", async () => {
    vi.useFakeTimers();
    const { logic, tags } = createPicker({ libraryResources: undefined });
    await logic.initialize();
    tags.searchUserTags.mockClear();

    logic.setQuery("serv");
    expect(logic.state.serverTagsLoadState).toBe("running");
    expect(tags.searchUserTags).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(200);

    expect(tags.searchUserTags).toHaveBeenCalledWith({
      query: "serv",
      limit: 50,
      offset: 0,
    });
    expect(logic.state.serverTagIds).toEqual(["s1"]);
    expect(logic.state.serverTagsLoadState).toBe("success");
  });

  it("removes the window listeners of a drag on cleanup", async () => {
    const { logic } = createPicker();
    await logic.initialize();
    logic.handleDragStart(logic.getVisibleNodes()[0]);
    expect(fakeWindow.count("keyup")).toBe(1);

    await logic.cleanup();

    expect(fakeWindow.count("keyup")).toBe(0);
  });
});
