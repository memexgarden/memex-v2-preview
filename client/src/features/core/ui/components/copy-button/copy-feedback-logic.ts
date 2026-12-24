import { Effect } from "effect";
import { Logic, type TaskState } from "@app/common/features/core/logic/logic";
import type { ClipboardServiceInterface } from "@/features/ui-environment/services/types";
import { copyTextToClipboard } from "@/features/core/utils/clipboard";

const COPY_FEEDBACK_DURATION_MS = 2_000;

export interface CopyFeedbackLogicDependencies {
  clipboard: ClipboardServiceInterface;
  browserWindow: Window;
}

export interface CopyFeedbackLogicProps {
  textToCopy: string;
  urlToOpen?: string;
}

interface CopyFeedbackLogicState {
  copyState: TaskState;
  copyError: string | null;
  isCopied: boolean;
}

export class CopyFeedbackLogic extends Logic<
  CopyFeedbackLogicDependencies & { initialInputs: CopyFeedbackLogicProps },
  CopyFeedbackLogicState
> {
  private resetTimerId: number | null = null;

  constructor(
    deps: CopyFeedbackLogicDependencies & {
      initialInputs: CopyFeedbackLogicProps;
    },
  ) {
    super({
      deps,
      initialState: { copyState: "pristine", copyError: null, isCopied: false },
    });
  }

  copy = async (): Promise<void> => {
    let failure: { error: unknown } | undefined;
    await this.executeTask("copy", () =>
      this.copyEffect().pipe(
        Effect.tapError((error) =>
          Effect.sync(() => {
            failure = { error };
          }),
        ),
        // Rule W: a started copy and its reserved tab finish also when the button closes.
        Effect.uninterruptible,
      ),
    );
    if (failure) throw failure.error;
  };

  private copyEffect(): Effect.Effect<void, unknown> {
    return Effect.gen({ self: this }, function* () {
      const { signal } = this;
      const { clipboard, browserWindow } = this.deps;
      const { textToCopy, urlToOpen } = this.currentInputs;
      let loginWindow: Window | null = null;
      yield* Effect.tryPromise({
        try: () => {
          const copyOperation = copyTextToClipboard(clipboard, textToCopy);
          // Reserve the tab during the click, then navigate after copying succeeds.
          loginWindow = urlToOpen
            ? browserWindow.open("about:blank", "_blank")
            : null;
          if (loginWindow) loginWindow.opener = null;
          return copyOperation;
        },
        catch: (error) => error,
      }).pipe(
        Effect.andThen(
          Effect.try({
            try: () => {
              if (urlToOpen) loginWindow?.location.replace(urlToOpen);
            },
            catch: (error) => error,
          }),
        ),
        Effect.tapError(() => Effect.sync(() => loginWindow?.close())),
      );
      if (signal.aborted) return;
      this.setState({ isCopied: true });
      if (this.resetTimerId != null) {
        browserWindow.clearTimeout(this.resetTimerId);
      }
      this.resetTimerId = browserWindow.setTimeout(() => {
        this.resetTimerId = null;
        this.setState({ isCopied: false });
      }, COPY_FEEDBACK_DURATION_MS);
    });
  }

  protected async onCleanup(): Promise<void> {
    if (this.resetTimerId != null) {
      this.deps.browserWindow.clearTimeout(this.resetTimerId);
      this.resetTimerId = null;
    }
  }
}
