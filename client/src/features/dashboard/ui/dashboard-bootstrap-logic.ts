import { Effect } from "effect";
import type { LoggerServiceInterface } from "@app/common/features/core/services/types";
import { Logic, type TaskState } from "@app/common/features/core/logic/logic";

export interface DashboardBootstrapLogicProps<Value> {
  getInitialBootstrap: () => Value;
  /** The persisted bootstrap where it can be read before the first render, else null. */
  readBootstrapSync: () => Value | null;
  loadBootstrap: () => Promise<Value>;
  isLandingDemoRoute: boolean;
  isSidebarDashboard: boolean;
  getCurrentAuthUser: () => Promise<{
    uid: string;
    isAnonymous?: boolean;
  } | null>;
  startLandingDemoSignup: (userId: string) => void;
}

export interface DashboardBootstrapLogicState<Value> {
  bootstrap: Value;
  isLandingDemoBannerVisible: boolean;
  loadBootstrapState: TaskState;
  loadBootstrapError: string | null;
  resolveLandingDemoBannerState: TaskState;
  resolveLandingDemoBannerError: string | null;
  landingDemoSignupState: TaskState;
  landingDemoSignupError: string | null;
  shouldRenderDeferredSidebarDashboardInner: boolean;
}

/** Owns the dashboard shell's asynchronous bootstrap and landing-demo lifecycle. */
export class DashboardBootstrapLogic<Value> extends Logic<
  {
    services: { logger: LoggerServiceInterface };
    initialInputs: DashboardBootstrapLogicProps<Value>;
  },
  DashboardBootstrapLogicState<Value>
> {
  private deferredSidebarFrameId: number | null = null;
  /** The constructor read the persisted bootstrap, so no load is needed. */
  private readonly hasReadBootstrapSync: boolean;
  constructor(deps: {
    services: { logger: LoggerServiceInterface };
    initialInputs: DashboardBootstrapLogicProps<Value>;
  }) {
    const props = deps.initialInputs;
    const persistedBootstrap = props.readBootstrapSync();

    super({
      deps,

      initialState: {
        bootstrap: persistedBootstrap ?? props.getInitialBootstrap(),
        isLandingDemoBannerVisible: false,
        loadBootstrapState: persistedBootstrap == null ? "pristine" : "success",
        loadBootstrapError: null,
        resolveLandingDemoBannerState: "pristine",
        resolveLandingDemoBannerError: null,
        landingDemoSignupState: "pristine",
        landingDemoSignupError: null,
        shouldRenderDeferredSidebarDashboardInner: !props.isSidebarDashboard,
      },
    });
    this.hasReadBootstrapSync = persistedBootstrap != null;
  }

  protected async onInitialize(): Promise<void> {
    if (!this.hasReadBootstrapSync) {
      void this.loadBootstrap();
    }
    void this.resolveLandingDemoBanner();
    this.scheduleSidebarDashboardInner();
  }

  protected async onCleanup(): Promise<void> {
    if (this.deferredSidebarFrameId != null) {
      window.cancelAnimationFrame(this.deferredSidebarFrameId);
      this.deferredSidebarFrameId = null;
    }
  }

  handleLandingDemoSignup = async (): Promise<void> => {
    if (this.state.landingDemoSignupState === "success") return;

    const signal = this.signal;
    await this.executeTask("landingDemoSignup", () =>
      this.readCurrentAuthUser().pipe(
        Effect.flatMap((authUser) =>
          Effect.try({
            try: () => {
              if (!authUser?.isAnonymous) {
                this.setState({ isLandingDemoBannerVisible: false });
                return;
              }
              this.currentInputs.startLandingDemoSignup(authUser.uid);
            },
            catch: (error) => error,
          }),
        ),
        Effect.tapError((error) =>
          Effect.sync(() => {
            if (signal.aborted) return;
            this.deps.services.logger.error(
              "Failed to start landing demo signup",
              { error },
            );
          }),
        ),
      ),
    );
  };

  private readCurrentAuthUser() {
    return Effect.tryPromise({
      try: () => this.currentInputs.getCurrentAuthUser(),
      catch: (error) => error,
    });
  }

  private loadBootstrap(): Promise<void> {
    const signal = this.signal;
    return this.executeTask("loadBootstrap", () =>
      Effect.tryPromise({
        try: () => this.currentInputs.loadBootstrap(),
        catch: (error) => error,
      }).pipe(
        Effect.map((bootstrap) => this.setState({ bootstrap })),
        Effect.tapError((error) =>
          Effect.sync(() => {
            if (signal.aborted) return;
            this.deps.services.logger.error(
              "Failed to load dashboard bootstrap state",
              { error },
            );
          }),
        ),
      ),
    );
  }

  private resolveLandingDemoBanner(): Promise<void> {
    if (
      !this.currentInputs.isLandingDemoRoute ||
      this.currentInputs.isSidebarDashboard
    ) {
      this.setState({ isLandingDemoBannerVisible: false });
      return Promise.resolve();
    }
    const signal = this.signal;
    return this.executeTask("resolveLandingDemoBanner", () =>
      this.readCurrentAuthUser().pipe(
        Effect.map((authUser) =>
          this.setState({
            isLandingDemoBannerVisible: authUser?.isAnonymous === true,
          }),
        ),
        Effect.tapError((error) =>
          Effect.sync(() => {
            if (signal.aborted) return;
            this.deps.services.logger.error(
              "Failed to resolve landing demo account state",
              { error },
            );
          }),
        ),
      ),
    );
  }

  private scheduleSidebarDashboardInner(): void {
    if (!this.currentInputs.isSidebarDashboard) {
      this.setState({ shouldRenderDeferredSidebarDashboardInner: true });
      return;
    }
    this.setState({ shouldRenderDeferredSidebarDashboardInner: false });
    this.deferredSidebarFrameId = window.requestAnimationFrame(() => {
      this.deferredSidebarFrameId = null;
      if (!this.signal.aborted) {
        this.setState({
          shouldRenderDeferredSidebarDashboardInner: true,
        });
      }
    });
  }
}
