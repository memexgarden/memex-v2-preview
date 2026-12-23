import { Effect, Result } from "effect";
import {
  cacheRead,
  runCacheRead,
  startCacheRead,
  type PendingCacheRead,
} from "@/features/core/utils/cache-read";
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
  private bootRead: PendingCacheRead<CurrentUserBootResult | null> | null =
    null;
  private librarySlot: Promise<CurrentUserBootResult | null> | null = null;

  invalidateBootRead(): void {
    this.bootRead?.cancel();
    this.bootRead = null;
    this.librarySlot = null;
  }

  confirmCachedUserSession(
    cachedUserId: string,
    bootBundle: Promise<CurrentUserBootResult | null>,
    options?: { hasAuthSession?: boolean },
  ): Promise<void> {
    return runCacheRead(
      Effect.gen({ self: this }, function* () {
        if (this.state.user?.id !== cachedUserId) return;
        const applied = yield* this.applyBundle(bootBundle, options);
        if (!applied) return;
        const confirmedUserId = this.state.user?.id;
        if (confirmedUserId && confirmedUserId !== cachedUserId) {
          yield* cacheRead(() => this.deps.refreshGlobalState({ force: true }));
        }
      }),
      this.signal,
    );
  }

  startCurrentUserBootBundle(): Promise<CurrentUserBootResult | null> {
    this.invalidateBootRead();
    const read = startCacheRead(
      cacheRead(() => this.deps.bgModules.auth.hydrateCurrentUserBootBundle()),
      this.signal,
    );
    this.bootRead = read;
    this.librarySlot = read.promise;
    // Session confirmation reports the error. A later library request must
    // not inherit a rejection from an unclaimed slot.
    void read.promise.catch(() => {
      if (this.librarySlot === read.promise) this.librarySlot = null;
    });
    return read.promise;
  }

  loadCurrentUserStateFromBootBundle(
    bootBundle: Promise<CurrentUserBootResult | null>,
    options?: { hasAuthSession?: boolean },
  ): Promise<void> {
    return runCacheRead(
      Effect.asVoid(this.applyBundle(bootBundle, options)),
      this.signal,
    );
  }

  private applyBundle(
    bootBundle: Promise<CurrentUserBootResult | null>,
    options?: { hasAuthSession?: boolean },
  ) {
    return Effect.gen({ self: this }, function* () {
      const result = yield* Effect.result(cacheRead(() => bootBundle));
      if (this.bootRead?.promise !== bootBundle) return false;
      if (Result.isFailure(result)) {
        this.deps.reportContentProcessingError(
          result.failure,
          "global-ui-state:boot-bundle",
        );
        const session = yield* Effect.result(
          cacheRead(() => this.deps.bgModules.auth.getCurrentAuthUser()),
        );
        if (this.bootRead?.promise !== bootBundle) return false;
        if (Result.isFailure(session)) {
          this.deps.reportContentProcessingError(
            session.failure,
            "global-ui-state:boot-bundle-session",
          );
          if (!this.state.user) this.deps.setUserState(null, false);
        } else if (!session.success || !this.state.user) {
          this.deps.setUserState(null, session.success != null);
        }
        return;
      }
      const bundle = result.success;
      if (bundle == null) {
        return yield* this.readCurrentUserState(options);
      }
      this.deps.setUserState(bundle.user, true, {
        trustUserEntitlements: true,
      });
      const userId = bundle.user.id.trim();
      if (
        this.state.user?.id.trim() === userId &&
        bundle.publicProfile?.userId.trim() === userId
      ) {
        this.deps.setCurrentUserPublicProfileHydratedUserId(userId);
        this.deps.applyCurrentUserPublicProfile(bundle.publicProfile);
        this.deps.setSharedState({
          currentUserPublicProfileLoadState: "success",
          currentUserPublicProfileLoadError: null,
        });
      }
      return true;
    }).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          if (this.bootRead?.promise === bootBundle) this.bootRead = null;
        }),
      ),
    );
  }

  takeLibraryBootBundle(userId: string): Promise<CurrentUserBootResult | null> {
    const slot = this.librarySlot;
    this.librarySlot = null;
    if (!slot) return Promise.resolve(null);
    return runCacheRead(
      cacheRead(() => slot).pipe(
        Effect.map((result) =>
          result?.user.id.trim() === userId ? result : null,
        ),
      ),
      this.signal,
    );
  }

  loadCurrentUserState(options?: { hasAuthSession?: boolean }): Promise<void> {
    return runCacheRead(
      Effect.asVoid(this.readCurrentUserState(options)),
      this.signal,
    );
  }

  private readCurrentUserState(options?: { hasAuthSession?: boolean }) {
    const boot = this.bootRead;
    const userId = this.state.user?.id;
    const current = () =>
      this.bootRead === boot && this.state.user?.id === userId;
    const auth = this.deps.bgModules.auth;
    return Effect.gen({ self: this }, function* () {
      let profile = yield* Effect.result(
        cacheRead(() => auth.hydrateCurrentUserProfile()),
      );
      if (!current()) return false;
      if (
        Result.isSuccess(profile) &&
        profile.success == null &&
        options?.hasAuthSession
      ) {
        profile = yield* Effect.result(
          cacheRead(() => auth.refreshCurrentUser(false)),
        );
        if (!current()) return false;
      }
      if (Result.isSuccess(profile)) {
        const user = profile.success;
        this.deps.setUserState(user, user != null, {
          trustUserEntitlements: true,
        });
        return true;
      }
      this.deps.reportContentProcessingError(
        profile.failure,
        "global-ui-state:boot-profile",
      );
      if (this.state.user != null) return false;
      const session = yield* Effect.result(
        cacheRead(() => auth.getCurrentAuthUser()),
      );
      if (!current()) return false;
      if (Result.isFailure(session)) {
        this.deps.reportContentProcessingError(
          session.failure,
          "global-ui-state:boot-profile-session",
        );
      }
      this.deps.setUserState(
        null,
        Result.isSuccess(session) && session.success != null,
      );
      return false;
    });
  }
}
