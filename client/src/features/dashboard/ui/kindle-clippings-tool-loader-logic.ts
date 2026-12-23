import { Effect } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import type { TaskState } from "@app/common/features/core/logic/logic";
import type { ExtUIContextType } from "@/features/core/live/ui/types";
import type { KindleClippingsToolModule } from "@/features/kindle-clippings/types";

interface KindleClippingsToolLoaderLogicState {
  tool: KindleClippingsToolModule | null;
  loadState: TaskState;
  loadError: string | null;
}

/** Loads the Kindle clippings tool logic when the import overlay opens. */
export class KindleClippingsToolLoaderLogic extends Logic<
  { initialInputs: { uiContext: ExtUIContextType } },
  KindleClippingsToolLoaderLogicState
> {
  constructor(deps: { initialInputs: { uiContext: ExtUIContextType } }) {
    super({
      deps,
      initialState: {
        tool: null,
        loadState: "pristine",
        loadError: null,
      },
    });
  }

  protected async onInitialize(): Promise<void> {
    const signal = this.signal;
    const { uiContext } = this.currentInputs;
    await this.executeTask("load", () =>
      Effect.tryPromise({
        try: () => uiContext.uiCapabilities.kindleClippingsTool.load(),
        catch: (error) => error,
      }).pipe(
        Effect.map((tool) => this.setState({ tool })),
        Effect.tapError((error) =>
          Effect.sync(() => {
            if (signal.aborted) return;
            uiContext.bgModules.errorHandling.events.emitDetached({
              type: "captureError",
              error,
              options: {
                context: "Failed to load the Kindle clippings import",
                errorClass: "yellow",
              },
            });
          }),
        ),
      ),
    );
  }
}
