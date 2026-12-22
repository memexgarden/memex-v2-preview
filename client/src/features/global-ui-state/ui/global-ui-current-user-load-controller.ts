import type { CurrentUserBootResult } from "@/features/auth/logic/types";
import type { GlobalUIPartDeps } from "./global-ui-host";

type GlobalUICurrentUserLoadControllerDeps = Pick<
  GlobalUIPartDeps,
  | "applyCurrentUserPublicProfile"
  | "bgModules"
  | "getSignal"
  | "getState"
  | "refreshGlobalState"
  | "reportContentProcessingError"
  | "services"
  | "setCurrentUserPublicProfileHydratedUserId"
  | "setSharedState"
  | "setUserState"
>;

/**
 * Loads the signed-in user from the boot bundle or from the profile read,
 * and keeps the library part of the boot bundle for the first library load.
 */
export class GlobalUICurrentUserLoadController {
  constructor(private readonly deps: GlobalUICurrentUserLoadControllerDeps) {}

  private get state() {
    return this.deps.getState();
  }

  private get signal() {
    return this.deps.getSignal();
  }

  /**
   * The boot bundle read for the library load. The consumer takes its slot,
   * so later loads use the regular reads.
   */
  private bootBundleForLibrary: Promise<CurrentUserBootResult | null> | null =
    null;

  async confirmCachedUserSession(
    cachedUserId: string,
    bootBundle: Promise<CurrentUserBootResult | null>,
    options?: { hasAuthSession?: boolean },
  ): Promise<void> {
    await this.loadCurrentUserStateFromBootBundle(bootBundle, options);
    if (this.signal.aborted) return;
    const confirmedUserId = this.state.user?.id ?? null;
    if (confirmedUserId != null && confirmedUserId !== cachedUserId) {
      await this.deps.refreshGlobalState({ force: true });
    }
  }

  /**
   * Starts the boot bundle read and stores its promise for the library load.
   * The bootstrap applies the public profile if it matches the bundle user.
   * If the read fails, the bootstrap reports the error and checks the session.
   */
  startCurrentUserBootBundle(): Promise<CurrentUserBootResult | null> {
    const bootBundle = this.deps.bgModules.auth.hydrateCurrentUserBootBundle();
    // Each consumer handles the failure it receives; this keeps a slot
    // that nobody takes from raising an unhandled rejection.
    bootBundle.catch(() => undefined);
    this.bootBundleForLibrary = bootBundle;
    return bootBundle;
  }

  /**
   * Applies the user from the boot bundle. Without a bundle (signed out,
   * auth callback route, new user) the regular hydration runs. A failed
   * bundle read is reported and leaves the session state as the regular
   * hydration leaves it after a failure.
   */
  async loadCurrentUserStateFromBootBundle(
    bootBundle: Promise<CurrentUserBootResult | null>,
    options?: { hasAuthSession?: boolean },
  ): Promise<void> {
    let result: CurrentUserBootResult | null;
    try {
      result = await bootBundle;
    } catch (error) {
      if (this.signal.aborted) return;
      this.deps.reportContentProcessingError(
        error,
        "global-ui-state:boot-bundle",
      );
      try {
        const authUser = await this.deps.bgModules.auth.getCurrentAuthUser();
        if (this.signal.aborted) return;
        if (authUser != null && this.state.user != null) return;
        // Without a user nothing shows the library or the public
        // profile, so a later load must not take this failed read.
        this.bootBundleForLibrary = null;
        this.deps.setUserState(null, authUser != null);
      } catch (sessionError) {
        if (this.signal.aborted) return;
        this.deps.reportContentProcessingError(
          sessionError,
          "global-ui-state:boot-bundle-session",
        );
        if (this.state.user != null) return;
        this.bootBundleForLibrary = null;
        this.deps.setUserState(null, false);
      }
      return;
    }
    if (this.signal.aborted) return;
    if (result == null) {
      await this.loadCurrentUserState(options);
      return;
    }
    this.deps.setUserState(result.user, true, { trustUserEntitlements: true });
    const bootUserId = result.user.id.trim();
    if (result.publicProfile?.userId.trim() === bootUserId) {
      this.deps.setCurrentUserPublicProfileHydratedUserId(bootUserId);
      this.deps.applyCurrentUserPublicProfile(result.publicProfile);
      this.deps.setSharedState({
        currentUserPublicProfileLoadState: "success",
        currentUserPublicProfileLoadError: null,
      });
    }
  }

  /**
   * Takes the boot bundle library slot once. Resolves null when there is no
   * bundle or it belongs to another user, so the caller uses its regular read.
   */
  async takeLibraryBootBundle(
    userId: string,
  ): Promise<CurrentUserBootResult | null> {
    const bootBundle = this.bootBundleForLibrary;
    this.bootBundleForLibrary = null;
    const result = bootBundle ? await bootBundle : null;
    return result?.user.id.trim() === userId ? result : null;
  }

  async loadCurrentUserState(options?: {
    hasAuthSession?: boolean;
  }): Promise<void> {
    const signal = this.signal;
    try {
      let user = await this.deps.bgModules.auth.hydrateCurrentUserProfile();
      if (signal.aborted) return;
      if (user == null && options?.hasAuthSession === true) {
        user = await this.deps.bgModules.auth.refreshCurrentUser(false);
      }
      this.deps.setUserState(user, user != null, {
        trustUserEntitlements: true,
      });
      return;
    } catch (error) {
      if (!signal.aborted) {
        this.deps.services.logger.error(
          "Failed to load current user during UI bootstrap",
          { error },
        );
      }
    }

    if (signal.aborted || this.state.user != null) {
      return;
    }

    try {
      const authUser = await this.deps.bgModules.auth.getCurrentAuthUser();
      this.deps.setUserState(null, authUser != null);
    } catch (error) {
      if (!signal.aborted) {
        this.deps.services.logger.error(
          "Failed to resolve auth session after UI bootstrap user load failure",
          { error },
        );
      }
      this.deps.setUserState(null, false);
    }
  }
}
