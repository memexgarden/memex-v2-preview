import { Effect } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import type { NavigateFunction } from "react-router-dom";
import { runCacheRead } from "@/features/core/utils/cache-read";
import type { ExtUIContextType } from "@/features/core/live/ui/types";

interface SharedResourceInvitePageLogicDependencies {
  inviteId: string;
  searchString: string;
  search: ExtUIContextType["bgModules"]["search"];
  navigate: NavigateFunction;
}

interface SharedResourceInvitePageLogicState {
  loadState: "running" | "success" | "error";
  errorMessage: string | null;
}

export type SharedResourceInvitePageLogicDeps = Record<never, never>;
export type SharedResourceInvitePageLogicProps =
  SharedResourceInvitePageLogicDependencies;

export class SharedResourceInvitePageLogic extends Logic<
  SharedResourceInvitePageLogicDeps & {
    initialInputs: SharedResourceInvitePageLogicProps;
  },
  SharedResourceInvitePageLogicState
> {
  private ready = false;

  private requestId = 0;

  constructor(
    deps: SharedResourceInvitePageLogicDeps & {
      initialInputs: SharedResourceInvitePageLogicProps;
    },
  ) {
    super({
      deps,
      initialState: { loadState: "running", errorMessage: null },
    });
  }

  protected async onInitialize(): Promise<void> {
    this.ready = true;
    void this.claimInvite();
  }

  protected onInputsChange(previous: SharedResourceInvitePageLogicProps): void {
    if (!this.ready) return;
    if (
      previous.inviteId !== this.currentInputs.inviteId ||
      previous.searchString !== this.currentInputs.searchString ||
      previous.search !== this.currentInputs.search
    ) {
      void this.claimInvite();
    }
  }

  protected async onCleanup(): Promise<void> {
    this.requestId += 1;
  }

  private claimInvite(): Promise<void> {
    return runCacheRead(this.claimInviteEffect());
  }

  private claimInviteEffect(): Effect.Effect<void> {
    return Effect.suspend(() => {
      const { signal } = this;
      const requestId = ++this.requestId;
      const isObsolete = () => signal.aborted || requestId !== this.requestId;
      this.setState({ loadState: "running", errorMessage: null });

      const { search, inviteId } = this.currentInputs;
      return Effect.tryPromise({
        try: () => search.claimSharedResourceInvite({ inviteId }),
        catch: (error) => error,
      }).pipe(
        Effect.flatMap(({ sharedResourceId }) =>
          Effect.try({
            try: () => {
              if (!isObsolete()) this.openSharedResource(sharedResourceId);
            },
            catch: (error) => error,
          }),
        ),
        Effect.catch((error) =>
          Effect.sync(() => {
            if (isObsolete()) return;
            this.setState({
              loadState: "error",
              errorMessage:
                error instanceof Error
                  ? error.message
                  : "Failed to claim shared invite",
            });
          }),
        ),
      );
    });
  }

  private openSharedResource(sharedResourceId: string): void {
    const nextParams = new URLSearchParams(this.currentInputs.searchString);
    nextParams.delete("sharedInvite");
    nextParams.set("sharedResourceId", sharedResourceId);
    this.currentInputs.navigate(`/dashboard?${nextParams.toString()}`, {
      replace: true,
    });
    this.setState({ loadState: "success" });
  }
}
