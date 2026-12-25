import { Effect } from "effect";
import { LatestRequest } from "@app/common/features/cancellation/utils/latest-request";
import { Logic } from "@app/common/features/core/logic/logic";
import { runTask } from "@app/common/features/core/logic/logic-task";
import type { DashboardInnerProps } from "../types";
import { isKindleClippingsDropFile } from "../utils/dashboard-drop-files";
import type { DashboardDroppedKindleImport } from "../utils/dashboard-kindle-import-types";
import { isFileDrag } from "../utils/dashboard-overlay-meta";

/** The parts of a React drag event the file drop reads. */
interface FileDragEvent {
  dataTransfer: DataTransfer;
  preventDefault(): void;
  stopPropagation(): void;
}

interface DashboardFileDropInputs {
  events: DashboardInnerProps["events"];
  kindleClippingsTool: DashboardInnerProps["bgModules"]["kindleClippingsTool"];
  getUserId: () => string | undefined;
  getIsFileDragActive: () => boolean;
  setFileDragActive: (value: boolean) => void;
  uploadDroppedFiles: (files: File[]) => Promise<void>;
}

export interface DashboardFileDropDeps {
  initialInputs: DashboardFileDropInputs;
}

export interface DashboardFileDropState {
  isFileDropOverlayOpen: boolean;
  /** A dropped Kindle clippings file waiting for the import dialog. */
  droppedKindleImport: DashboardDroppedKindleImport | null;
}

/**
 * Files dropped on the dashboard or picked in its file drop overlay: Kindle
 * clippings and other files to upload.
 */
export class DashboardFileDropLogic extends Logic<
  DashboardFileDropDeps,
  DashboardFileDropState
> {
  /** Drag enter and leave also fire for the dashboard's children. */
  private fileDragDepth = 0;
  private filePickerInput: HTMLInputElement | null = null;
  private readonly kindleReadRequest = new LatestRequest(() => this.signal);

  constructor(deps: DashboardFileDropDeps) {
    super({
      deps,
      initialState: {
        isFileDropOverlayOpen: false,
        droppedKindleImport: null,
      },
    });
  }

  setFilePickerInput = (input: HTMLInputElement | null): void => {
    this.filePickerInput = input;
  };

  openFileDropOverlay = (): void => {
    this.setState({ isFileDropOverlayOpen: true });
  };

  closeFileDropOverlay = (): void => {
    this.fileDragDepth = 0;
    this.currentInputs.setFileDragActive(false);
    this.setState({ isFileDropOverlayOpen: false });
  };

  closeDroppedKindleImport = (): void => {
    this.setState({ droppedKindleImport: null });
  };

  openFilePicker = (): void => {
    this.filePickerInput?.click();
  };

  handleFileDragEnter = (event: FileDragEvent): void => {
    if (!isFileDrag(event.dataTransfer)) {
      return;
    }
    event.preventDefault();
    this.fileDragDepth += 1;
    this.currentInputs.setFileDragActive(true);
  };

  handleFileDragOver = (event: FileDragEvent): void => {
    if (!isFileDrag(event.dataTransfer)) {
      return;
    }
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
    const { getIsFileDragActive, setFileDragActive } = this.currentInputs;
    if (!getIsFileDragActive()) {
      setFileDragActive(true);
    }
  };

  handleFileDragLeave = (event: FileDragEvent): void => {
    if (!isFileDrag(event.dataTransfer)) {
      return;
    }
    event.preventDefault();
    this.fileDragDepth = Math.max(0, this.fileDragDepth - 1);
    if (this.fileDragDepth === 0) {
      this.currentInputs.setFileDragActive(false);
    }
  };

  handleFileDrop = (event: FileDragEvent): boolean => {
    if (!isFileDrag(event.dataTransfer)) {
      return false;
    }
    event.preventDefault();
    event.stopPropagation();
    this.closeFileDropOverlay();
    return this.importDashboardFiles(Array.from(event.dataTransfer.files));
  };

  handleFilePickerChange = (event: {
    currentTarget: HTMLInputElement;
  }): void => {
    const selectedFiles = Array.from(event.currentTarget.files ?? []);
    event.currentTarget.value = "";
    if (selectedFiles.length === 0) {
      return;
    }
    this.setState({ isFileDropOverlayOpen: false });
    this.importDashboardFiles(selectedFiles);
  };

  private importDashboardFiles(files: File[]): boolean {
    if (files.length === 0) {
      return false;
    }
    const kindleClippingsFile = files.find(isKindleClippingsDropFile);
    if (kindleClippingsFile) {
      void this.openKindleClippingsImport(kindleClippingsFile);
      return true;
    }
    void this.currentInputs.uploadDroppedFiles(files);
    return true;
  }

  private async openKindleClippingsImport(file: File): Promise<void> {
    const signal = this.kindleReadRequest.start();
    const { kindleClippingsTool, events, getUserId } = this.currentInputs;
    const userId = getUserId();
    const outcome = await runTask({
      name: "openKindleClippingsImport",
      signal,
      deps: this.deps,
      task: () =>
        Effect.gen({ self: this }, function* () {
          const previousManualImportStartedAt = yield* Effect.tryPromise({
            try: async () =>
              userId
                ? kindleClippingsTool.getLastManualImportStartedAt(userId)
                : null,
            catch: (error) => error,
          });
          const sourceText = yield* Effect.tryPromise({
            try: () => file.text(),
            catch: (error) => error,
          });
          this.setState({
            droppedKindleImport: {
              fileName: file.name,
              sourceText,
              manualImportStartedAt: Date.now(),
              previousManualImportStartedAt,
            },
          });
        }),
    });
    if (
      signal.aborted ||
      outcome.kind === "success" ||
      outcome.kind === "interrupted"
    ) {
      return;
    }
    events.emitDetached({
      type: "showError",
      errorCategory: "red",
      message:
        outcome.error instanceof Error
          ? outcome.error.message
          : "Failed to read My Clippings file.",
    });
  }
}
