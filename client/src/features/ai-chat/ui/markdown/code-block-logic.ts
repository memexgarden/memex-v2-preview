import { Effect } from "effect";
import { Logic, type TaskState } from "@app/common/features/core/logic/logic";
import type { ExtUIContextType } from "@/features/core/live/ui/types";

type CodeBlockState = {
  copyState: TaskState;
  copied: boolean;
  copyError: string | null;
};
type CodeBlockDependencies = {
  bgModules: {
    errorHandling: Pick<
      ExtUIContextType["bgModules"]["errorHandling"],
      "events"
    >;
  };
  services: {
    clipboard: Pick<ExtUIContextType["services"]["clipboard"], "copyText">;
  };
  initialInputs: { source: string };
};

export class CodeBlockLogic extends Logic<
  CodeBlockDependencies,
  CodeBlockState
> {
  constructor(deps: CodeBlockDependencies) {
    super({
      deps,
      initialState: {
        copyState: "pristine",
        copied: false,
        copyError: null,
      },
    });
  }

  async copy(): Promise<void> {
    this.setState({ copyError: null, copied: false });
    await this.executeTask("copy", () => this.copyEffect());
  }

  // A started copy ends and reports its failure also after the chat closes.
  private copyEffect(): Effect.Effect<void, unknown> {
    return Effect.uninterruptible(
      Effect.gen({ self: this }, function* () {
        const signal = this.signal;
        yield* Effect.tryPromise({
          try: () =>
            this.deps.services.clipboard.copyText(this.currentInputs.source),
          catch: (error) => error,
        }).pipe(
          Effect.tapError((error) =>
            Effect.sync(() => this.reportFailedCopy(error)),
          ),
        );
        if (signal.aborted) return;
        this.setState({ copied: true });
        const timeout = setTimeout(
          () => this.setState({ copied: false }),
          2000,
        );
        this.registerCleanup(() => clearTimeout(timeout));
      }),
    );
  }

  private reportFailedCopy(error: unknown): void {
    this.deps.bgModules.errorHandling.events.emitDetached({
      type: "captureError",
      error,
      options: {
        context: "Copy chat code block",
        errorClass: "red",
      },
    });
  }
}
