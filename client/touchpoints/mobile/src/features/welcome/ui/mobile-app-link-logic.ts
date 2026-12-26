import { Effect } from "effect";
import { Logic, type TaskState } from "@app/common/features/core/logic/logic";
import type { NativeAppLinkServiceInterface } from "../services/types";
import type { WelcomeScreenSearchParams } from "./welcome-screen-state";

export interface MobileAppLinkLogicDeps {
  appLinks: NativeAppLinkServiceInterface;
  errorHandling: {
    captureError(
      error: unknown,
      options: { context: string; errorClass: "yellow" },
    ): void;
  };
}

export interface MobileAppLinkLogicState {
  searchParams: WelcomeScreenSearchParams;
  resolveInitialLinkState: TaskState;
  resolveInitialLinkError: string | null;
}

/** The search params of the latest link that opened the app. */
export class MobileAppLinkLogic extends Logic<
  MobileAppLinkLogicDeps,
  MobileAppLinkLogicState
> {
  constructor(deps: MobileAppLinkLogicDeps) {
    super({
      deps,
      initialState: {
        searchParams: {},
        resolveInitialLinkState: "pristine",
        resolveInitialLinkError: null,
      },
    });
  }

  protected async onInitialize(): Promise<void> {
    const signal = this.signal;
    let initialSearchParams: WelcomeScreenSearchParams | null = null;
    if (this.state.resolveInitialLinkState === "pristine") {
      try {
        initialSearchParams =
          this.deps.appLinks.getInitialSearchParamsSync?.() ?? null;
      } catch {
        // The async resolver retries the synchronous lookup and reports failures.
      }
    }
    let hasReceivedLink = false;
    this.registerCleanup(
      this.deps.appLinks.subscribeToSearchParams((searchParams) => {
        hasReceivedLink = true;
        this.setState({ searchParams });
      }),
    );
    // A restart keeps the links it already read.
    if (this.state.resolveInitialLinkState !== "pristine") {
      return;
    }
    if (initialSearchParams !== null) {
      this.setState({
        ...(hasReceivedLink ? {} : { searchParams: initialSearchParams }),
        resolveInitialLinkState: "success",
      });
      return;
    }
    await this.executeTask("resolveInitialLink", () =>
      Effect.tryPromise({
        try: () => this.deps.appLinks.getInitialSearchParams(),
        catch: (error) => error,
      }).pipe(
        Effect.tapError((error) =>
          Effect.sync(() => {
            if (signal.aborted) return;
            this.deps.errorHandling.captureError(error, {
              context: "Failed to read the mobile app launch link",
              errorClass: "yellow",
            });
          }),
        ),
        Effect.map((searchParams) => {
          if (!signal.aborted && !hasReceivedLink)
            this.setState({ searchParams });
        }),
      ),
    );
  }
}
