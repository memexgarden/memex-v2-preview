import { describe, expect, it, vi } from "vitest";
import type { TagFolder } from "../types";
import { DEFAULT_SPACE_BETWEEN } from "../utils/item-order";
import {
  TagPickerBackgroundLogic,
  type Deps,
} from "./tag-picker-background-logic";

vi.mock("@app/common/features/core/utils/generate-uuid", () => ({
  generateUUID: () => "new-uuid",
}));

function setup(parent: Partial<TagFolder> | null = null) {
  const tagPicker = {
    createFolder: vi.fn(async () => undefined),
    getFolder: vi.fn(async () => parent),
    addFolderMember: vi.fn(async () => undefined),
    updateFolder: vi.fn(async () => undefined),
  };
  // No page interactions: the tag picker makes its IDs itself.
  const logic = new TagPickerBackgroundLogic({
    folderLocks: navigator.locks,
    services: { auth: { getCurrentUser: async () => ({ uid: "user-1" }) } },
    storage: { tagPicker },
  } as unknown as Deps);
  return { logic, tagPicker };
}

describe("TagPickerBackgroundLogic.createFolder", () => {
  it("makes an ID for a folder without one, and puts it last in its parent", async () => {
    const { logic, tagPicker } = setup({
      members: [{ id: "a", type: "tag", position: 1000 }],
    });

    await expect(
      logic.remoteInterface.createFolder("Reading", "parent"),
    ).resolves.toBe("new-uuid");

    expect(tagPicker.createFolder).toHaveBeenCalledExactlyOnceWith(
      "user-1",
      expect.objectContaining({
        id: "new-uuid",
        name: "Reading",
        parent_id: "parent",
        members: [],
      }),
    );
    expect(tagPicker.addFolderMember).toHaveBeenCalledExactlyOnceWith(
      "user-1",
      "parent",
      {
        id: "new-uuid",
        type: "folder",
        position: 1000 + DEFAULT_SPACE_BETWEEN,
      },
    );
  });

  it("keeps the ID and the position of the caller", async () => {
    const { logic, tagPicker } = setup({ members: [] });

    await expect(
      logic.remoteInterface.createFolder("Reading", "parent", " given ", 7),
    ).resolves.toBe("given");

    expect(tagPicker.addFolderMember).toHaveBeenCalledExactlyOnceWith(
      "user-1",
      "parent",
      { id: "given", type: "folder", position: 7 },
    );
  });
});
