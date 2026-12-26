import { describe, expect, it, onTestFinished, vi } from "vitest";
import { EventEmitter } from "@app/common/features/core/events/event-emitter";
import { MemoryLoggerService } from "@app/common/features/core/services/memory-logger-service";
import type { ErrorHandlingBackgroundEvent } from "@/features/error-handling/logic/types";
import { toastManager } from "@/features/core/ui/coss/toast";
import type { ResourcePickerRow } from "./index";
import { ResourcePickerListLogic } from "./resource-picker-list-logic";

const SAMPLE_ROW: ResourcePickerRow = {
  id: "tag-1",
  rowId: "tag-1",
  type: "tag",
  title: "Reading",
};

async function setupLogic(
  onSelectRow: (row: ResourcePickerRow) => Promise<void>,
) {
  const capturedErrors: ErrorHandlingBackgroundEvent[] = [];
  const errorEvents = new EventEmitter<ErrorHandlingBackgroundEvent>();
  errorEvents.listen((event) => {
    capturedErrors.push(event);
  });
  const logic = new ResourcePickerListLogic({
    storage: {},
    services: { logger: new MemoryLoggerService() },
    api: {},
    errorHandling: { events: errorEvents } as never,
    initialInputs: {
      rows: [SAMPLE_ROW],
      mode: "filter",
      onSelectRow,
    },
  });
  await logic.initialize();
  onTestFinished(() => logic.cleanup());
  return { logic, capturedErrors };
}

describe("ResourcePickerListLogic.selectRow", () => {
  it("reports a failed selection and shows a toast while active", async () => {
    const addToast = vi.spyOn(toastManager, "add").mockReturnValue("toast-1");
    onTestFinished(() => addToast.mockRestore());
    const failure = new Error("Write failed");
    const { logic, capturedErrors } = await setupLogic(async () => {
      throw failure;
    });

    await logic.selectRow(SAMPLE_ROW);

    expect(logic.state.selectRowState).toBe("error");
    expect(capturedErrors).toEqual([
      {
        type: "captureError",
        error: failure,
        options: {
          context: "resource-picker:select-row",
          errorClass: "yellow",
        },
      },
    ]);
    expect(addToast).toHaveBeenCalledExactlyOnceWith({
      type: "error",
      title: "Could not select this item",
    });
  });

  it("finishes an accepted selection and reports its failure after cleanup without showing a toast", async () => {
    const addToast = vi.spyOn(toastManager, "add").mockReturnValue("toast-2");
    onTestFinished(() => addToast.mockRestore());
    let rejectSelection = (_error: Error) => {};
    const pendingSelection = new Promise<void>((_resolve, reject) => {
      rejectSelection = reject;
    });
    const { logic, capturedErrors } = await setupLogic(() => pendingSelection);

    const selection = logic.selectRow(SAMPLE_ROW);
    await logic.cleanup();
    const failure = new Error("Late write failed");
    rejectSelection(failure);
    await selection;

    expect(capturedErrors).toEqual([
      {
        type: "captureError",
        error: failure,
        options: {
          context: "resource-picker:select-row",
          errorClass: "yellow",
        },
      },
    ]);
    expect(addToast).not.toHaveBeenCalled();
  });
});
