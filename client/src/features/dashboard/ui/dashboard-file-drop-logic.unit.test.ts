import { describe, expect, it, onTestFinished } from "vitest";
import type { ExtUIEvent } from "@/features/core/live/ui/types";
import { setupSharedReadApp } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { DashboardFileDropLogic } from "./dashboard-file-drop-logic";

/** A clippings file whose read ends when the test says so. */
class HeldFile extends File {
  readonly started = Promise.withResolvers<void>();
  readonly content = Promise.withResolvers<string>();

  constructor() {
    super([], "My Clippings.txt", { type: "text/plain" });
  }

  override text(): Promise<string> {
    this.started.resolve();
    return this.content.promise;
  }
}

async function dropClippings() {
  const { globalLogic, bgModules } = await setupSharedReadApp();
  const errors: string[] = [];
  const stop = globalLogic.events.listen((event: ExtUIEvent) => {
    if (event.type === "showError") errors.push(event.message);
  });
  const logic = new DashboardFileDropLogic({
    initialInputs: {
      events: globalLogic.events,
      kindleClippingsTool: bgModules.kindleClippingsTool,
      getUserId: () => globalLogic.state.user?.id,
      getIsFileDragActive: () => false,
      setFileDragActive: () => {},
      uploadDroppedFiles: async () => {},
    },
  });
  await logic.initialize();
  onTestFinished(async () => {
    stop();
    await logic.cleanup();
  });
  const drop = async () => {
    const file = new HeldFile();
    logic.handleFilePickerChange({
      currentTarget: {
        files: [file],
        value: "",
      } as unknown as HTMLInputElement,
    });
    await file.started.promise;
    return file;
  };
  return { logic, drop, file: await drop(), errors };
}

const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("DashboardFileDropLogic Kindle clippings", () => {
  it("opens the import dialog with the text of the file", async () => {
    const { logic, file, errors } = await dropClippings();
    file.content.resolve("clippings");
    await settled();
    expect(logic.state.droppedKindleImport).toMatchObject({
      fileName: "My Clippings.txt",
      sourceText: "clippings",
      previousManualImportStartedAt: null,
    });
    expect(errors).toEqual([]);
  });

  it("keeps the newest file when an earlier read ends later", async () => {
    const { logic, drop, file } = await dropClippings();
    const newest = await drop();
    newest.content.resolve("newest");
    await settled();
    file.content.resolve("earlier");
    await settled();
    expect(logic.state.droppedKindleImport?.sourceText).toBe("newest");
  });

  it("shows a failed file read while the dashboard is open", async () => {
    const { file, errors } = await dropClippings();
    file.content.reject(new Error("read failed"));
    await settled();
    expect(errors).toEqual(["read failed"]);
  });

  it("shows no failed file read after the dashboard closes", async () => {
    const { logic, file, errors } = await dropClippings();
    await logic.cleanup();
    file.content.reject(new Error("read failed"));
    await settled();
    expect(errors).toEqual([]);
  });
});
