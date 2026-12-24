import { Effect } from "effect";
import type { LoggerServiceInterface } from "@app/common/features/core/services/types";
import { Logic } from "@app/common/features/core/logic/logic";
import type { TaskState } from "@app/common/features/core/logic/logic";
import { toastManager } from "@/features/core/ui/coss/toast";
import type { ExtDependencies } from "@/features/core/live/types";
import type { EditorCopyFormat } from "../../utils/editor-copy/types";

type StopPropagationEvent = {
  stopPropagation: () => void;
};

const COPIED_RESET_DELAY_MS = 2_000;

interface EditorCopyLogicProps {
  onCopy: (format: EditorCopyFormat) => void | Promise<void>;
}

interface EditorCopyLogicState {
  isOpen: boolean;
  copyState: TaskState;
  copyError: string | null;
  isCopied: boolean;
  buttonElement: HTMLDivElement | null;
}

type EditorCopyLogicDependencies = {
  initialInputs: EditorCopyLogicProps;
  errorHandling: ExtDependencies["bgModules"]["errorHandling"];
  services: { logger: LoggerServiceInterface };
};

export class EditorCopyLogic extends Logic<
  EditorCopyLogicDependencies,
  EditorCopyLogicState
> {
  private copiedResetTimeoutId: ReturnType<typeof setTimeout> | null = null;

  constructor(deps: EditorCopyLogicDependencies) {
    super({
      deps,
      initialState: {
        isOpen: false,
        copyState: "pristine",
        copyError: null,
        isCopied: false,
        buttonElement: null,
      },
    });
  }

  setButtonElement = (element: HTMLDivElement | null): void => {
    this.setState({ buttonElement: element });
  };

  stopPropagation = (event: StopPropagationEvent): void => {
    event.stopPropagation();
  };

  openMenu = (event: StopPropagationEvent): void => {
    event.stopPropagation();
    this.clearCopiedResetTimeout();
    this.setState({ isCopied: false, isOpen: true });
  };

  closeMenu = (): void => this.setState({ isOpen: false });

  handleMenuItemClick = (
    event: StopPropagationEvent,
    format: EditorCopyFormat,
  ): void => {
    event.stopPropagation();
    void this.copy(format);
  };

  protected async onCleanup(): Promise<void> {
    this.clearCopiedResetTimeout();
  }

  private copy(format: EditorCopyFormat): Promise<void> {
    return this.executeTask("copy", () => this.copyEffect(format));
  }

  // A started copy ends and reports its failure also after the editor closes.
  private copyEffect(format: EditorCopyFormat): Effect.Effect<void, unknown> {
    return Effect.uninterruptible(
      Effect.gen({ self: this }, function* () {
        const signal = this.signal;
        this.setState({ isOpen: false, isCopied: false });
        yield* Effect.tryPromise({
          try: async () => this.currentInputs.onCopy(format),
          catch: (error) => error,
        }).pipe(
          Effect.tapError((error) =>
            Effect.sync(() => this.reportFailedCopy(error, signal)),
          ),
        );
        if (!signal.aborted) this.markCopied();
      }),
    );
  }

  private reportFailedCopy(error: unknown, signal: AbortSignal): void {
    this.deps.errorHandling.events.emitDetached({
      type: "captureError",
      error,
      options: {
        context: "editor-copy:copy",
        errorClass: "yellow",
      },
    });
    if (!signal.aborted) {
      toastManager.add({
        type: "error",
        title: "Could not copy editor content",
      });
    }
    this.deps.services.logger.error("Failed to copy editor content", {
      error,
    });
  }

  private markCopied(): void {
    this.clearCopiedResetTimeout();
    this.setState({ isCopied: true });
    this.copiedResetTimeoutId = setTimeout(() => {
      this.setState({ isCopied: false });
      this.copiedResetTimeoutId = null;
    }, COPIED_RESET_DELAY_MS);
  }

  private clearCopiedResetTimeout(): void {
    if (this.copiedResetTimeoutId == null) {
      return;
    }
    clearTimeout(this.copiedResetTimeoutId);
    this.copiedResetTimeoutId = null;
  }
}
