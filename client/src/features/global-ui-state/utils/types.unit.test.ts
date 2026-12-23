import { describe, expect, it } from "vitest";
import {
  isBulkImportRunning,
  type SaveContentBulkImportProgressListItem,
  type SaveContentBulkImportProgressState,
  type SaveContentBulkImportProgressTrigger,
} from "../types";

function progress(
  trigger: SaveContentBulkImportProgressTrigger,
  ...statuses: SaveContentBulkImportProgressListItem["status"][]
): SaveContentBulkImportProgressState {
  return {
    jobs: [
      {
        id: "6355afcd-9a8f-4c6b-b346-57ce4c2a7f36",
        trigger,
        items: statuses.map((status, index) => ({
          processingRequestId: `request-${index}`,
          url: `https://example.com/${index}`,
          status,
        })),
        tagIds: [],
        isExpanded: false,
        pollState: "pristine",
        createdAt: 0,
      },
    ],
  };
}

describe("isBulkImportRunning", () => {
  it("runs until each item of the trigger's import settles", () => {
    expect(isBulkImportRunning(null, "search-bar")).toBe(false);
    expect(
      isBulkImportRunning(
        progress("search-bar", "succeeded", "queued"),
        "search-bar",
      ),
    ).toBe(true);
    expect(
      isBulkImportRunning(progress("search-bar", "running"), "search-bar"),
    ).toBe(true);
    expect(
      isBulkImportRunning(
        progress("search-bar", "succeeded", "failed"),
        "search-bar",
      ),
    ).toBe(false);
  });

  it("ignores the import of another trigger", () => {
    expect(
      isBulkImportRunning(progress("add-content", "running"), "search-bar"),
    ).toBe(false);
  });
});
