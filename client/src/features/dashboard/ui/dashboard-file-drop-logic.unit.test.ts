import { describe, expect, it, vi } from "vitest";
import {
  DashboardFileDropLogic,
  type DashboardFileDropDeps,
} from "./dashboard-file-drop-logic";

function setup() {
  const previousImport = Promise.withResolvers<number | null>();
  const emitDetached = vi.fn();
  const logic = new DashboardFileDropLogic({
    initialInputs: {
      events: { emitDetached },
      kindleClippingsTool: {
        getLastManualImportStartedAt: () => previousImport.promise,
      },
      getIsFileDragActive: () => false,
      setFileDragActive: () => {},
      uploadDroppedFiles: async () => {},
    } as unknown as DashboardFileDropDeps["initialInputs"],
  });
  const dropClippings = () =>
    logic.handleFileDrop({
      dataTransfer: {
        types: ["Files"],
        files: [new File([""], "My Clippings.txt", { type: "text/plain" })],
      } as unknown as DataTransfer,
      preventDefault: () => {},
      stopPropagation: () => {},
    });
  return { logic, previousImport, emitDetached, dropClippings };
}

const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("DashboardFileDropLogic Kindle clippings", () => {
  it.each([
    { closed: false, shown: 1 },
    { closed: true, shown: 0 },
  ])(
    "shows $shown errors for a failed read when closed is $closed",
    async ({ closed, shown }) => {
      const { logic, previousImport, emitDetached, dropClippings } = setup();
      await logic.initialize();
      expect(dropClippings()).toBe(true);
      if (closed) await logic.cleanup();
      previousImport.reject(new Error("read failed"));
      await settled();
      expect(emitDetached).toHaveBeenCalledTimes(shown);
      await logic.cleanup();
    },
  );
});
