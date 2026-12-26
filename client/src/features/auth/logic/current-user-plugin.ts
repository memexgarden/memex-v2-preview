import { Effect } from "effect";
import type { AuthUser } from "@app/common/features/auth/services/types";
import { LogicPlugin } from "@app/common/features/core/logic/logic-plugin";
import type { UserDoc } from "@app/common/features/users/types";
import type { AuthCurrentUserCacheStorage } from "../storage/auth-current-user-cache-storage";
import type { SettingsSave } from "@/features/core/utils/latest-settings-save";
import { isCacheableUser } from "../utils/current-user-profile";

type Deps = {
  currentUserCacheStorage: Pick<
    AuthCurrentUserCacheStorage,
    "get" | "set" | "remove"
  >;
};

/**
 * The user record of the session, in memory and in this device's storage,
 * with the profile reads for it that run now.
 */
export class CurrentUserPlugin extends LogicPlugin<
  Deps,
  Record<string, never>
> {
  private currentUser: UserDoc | null = null;
  private lastHydratedAuthUserId: string | null | undefined = undefined;
  private hydration: Promise<UserDoc | null> | null = null;
  private hydrationUserId: string | null | undefined = undefined;
  private revalidation: Promise<void> | null = null;
  private revalidationUserId: string | null = null;
  latestSettingsSave: SettingsSave | undefined;

  constructor(deps: Deps) {
    super({ deps, initialState: {} });
  }

  get user(): UserDoc | null {
    return this.currentUser;
  }

  setUser(user: UserDoc | null): void {
    this.currentUser = user;
    this.lastHydratedAuthUserId = user?.id ?? null;
  }

  /** The session whose profile was read last; undefined asks for a new read. */
  setHydratedAuthUserId(authUserId: string | null | undefined): void {
    this.lastHydratedAuthUserId = authUserId;
  }

  isHydratedFor(authUserId: string | null): boolean {
    return this.lastHydratedAuthUserId === authUserId;
  }

  async persist(): Promise<void> {
    const { currentUserCacheStorage } = this.deps;
    const user = this.currentUser;
    await (user
      ? currentUserCacheStorage.set({ user })
      : currentUserCacheStorage.remove());
  }

  async clear(): Promise<void> {
    this.setUser(null);
    await this.persist();
  }

  async readStoredUser(): Promise<UserDoc | null> {
    const cached = await this.deps.currentUserCacheStorage.get();
    return cached && isCacheableUser(cached.user) ? cached.user : null;
  }

  restore(
    authUser: AuthUser,
    signal: AbortSignal,
  ): Effect.Effect<UserDoc | null> {
    return Effect.promise(() => this.readStoredUser().catch(() => null)).pipe(
      Effect.map((user) => {
        if (signal.aborted || user?.id !== authUser.uid) return null;
        this.setUser(user);
        return user;
      }),
    );
  }

  get pendingHydration(): Promise<UserDoc | null> | null {
    return this.hydration;
  }

  getPendingHydrationFor(
    authUserId: string | null,
  ): Promise<UserDoc | null> | null {
    return this.hydrationUserId === authUserId ? this.hydration : null;
  }

  startHydration(
    authUserId: string | null,
    hydration: Promise<UserDoc | null>,
  ): void {
    this.hydration = hydration;
    this.hydrationUserId = authUserId;
  }

  /** A hydration that started later stays. */
  endHydration(hydration: Promise<UserDoc | null>): void {
    if (this.hydration === hydration) {
      this.hydration = null;
      this.hydrationUserId = undefined;
    }
  }

  isRevalidating(userId: string): boolean {
    return this.revalidation != null && this.revalidationUserId === userId;
  }

  startRevalidation(userId: string, revalidation: Promise<void>): void {
    this.revalidation = revalidation;
    this.revalidationUserId = userId;
  }

  endRevalidation(revalidation: Promise<void>): void {
    if (this.revalidation === revalidation) {
      this.revalidation = null;
      this.revalidationUserId = null;
    }
  }
}
