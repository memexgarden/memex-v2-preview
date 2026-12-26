// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import type { TagEntity } from "@app/common/features/page-interactions/types";
import { setupDashboardActionBarTest } from "./test-dashboard-action-bar";

describe("DashboardActionBarLogic.importAddContentUrls", () => {
  it("logs a failed URL import after the action bar cleans up", async () => {
    const { logic, globalLogic, logger } = await setupDashboardActionBarTest();
    let rejectImport = (_error: Error) => {};
    const pendingImport = new Promise<void>((_resolve, reject) => {
      rejectImport = reject;
    });
    const importSpy = vi
      .spyOn(globalLogic, "importDashboardUrls")
      .mockReturnValue(pendingImport);

    logic.openAddContent();
    logic.setAddContentText("https://example.com/a, https://example.com/b");
    logic.selectAddContentTag({ id: "tag-1" } as TagEntity);
    logic.importAddContentUrls();

    expect(logic.state.isAddContentOpen).toBe(false);
    expect(logic.state.addContentText).toBe("");
    expect(logic.state.addContentSelectedTagIds).toEqual([]);
    expect(importSpy).toHaveBeenCalledExactlyOnceWith({
      urls: ["https://example.com/a", "https://example.com/b"],
      source: "dashboard-manual",
      trigger: "add-content",
      tagIds: ["tag-1"],
    });

    await logic.cleanup();
    const failure = new Error("Import rejected after close");
    rejectImport(failure);

    await vi.waitFor(() => {
      expect(logger.entries).toContainEqual(
        expect.objectContaining({
          level: "error",
          message: "Failed to import dashboard URLs",
        }),
      );
    });
  });
});
