import { Effect } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import type { OptionsContextType } from "@/features/core/live/options-script/types";
import type { UserDoc } from "@app/common/features/users/types";
import type { TaskState } from "@app/common/features/core/logic/logic";

export interface HelpPageLogicState {
  loadState: TaskState;
  loadError: string | null;
  iframeLoaded: boolean;
  user: UserDoc | null;
}

type Modules = OptionsContextType["bgModules"];
export interface HelpPageLogicDependencies extends Partial<
  Pick<OptionsContextType, "services" | "globalLogic" | "storage">
> {
  bgModules: {
    auth: Pick<Modules["auth"], "getCurrentUser">;
    errorHandling: {
      events: Pick<Modules["errorHandling"]["events"], "emitDetached">;
    };
  };
}

export class HelpPageLogic extends Logic<
  HelpPageLogicDependencies,
  HelpPageLogicState
> {
  constructor(deps: HelpPageLogicDependencies) {
    super({
      deps,
      initialState: {
        loadState: "pristine",
        loadError: null,
        iframeLoaded: false,
        user: null,
      },
    });
  }

  protected onInitialize() {
    const { signal } = this;
    const { auth, errorHandling } = this.deps.bgModules;
    return this.executeTask("load", () =>
      Effect.tryPromise({
        try: () => auth.getCurrentUser(),
        catch: (error) => error,
      }).pipe(
        Effect.map((user) => this.setState({ user })),
        Effect.tapError((error) =>
          Effect.sync(() => {
            if (signal.aborted) return;
            errorHandling.events.emitDetached({
              type: "captureError",
              error,
              options: { context: "help-page:load-user", errorClass: "yellow" },
            });
          }),
        ),
      ),
    );
  }

  setIframeLoaded = () => {
    this.setState({ iframeLoaded: true });
  };
}
