import { Effect } from "effect";
import type {
  PageUserProfile,
  UserDoc,
  UserSettings,
} from "@app/common/features/users/types";
import { DEFAULT_AI_CHAT_SELECTED_MODEL_IDS } from "@app/common/features/ai-chat/types";
import type { PublicUserProfile } from "@app/common/features/users/handlers/types";
import {
  hydrateUserSettingsFromStorage,
  preserveSensitiveUserSettings,
  sanitizeOpenRouterApiKeyForClientSettings,
  serializeUserSettingsForStorage,
} from "@app/common/features/core/utils/settings/user-settings-serialization";
import { preserveHiddenOpenRouterApiKey } from "@app/common/features/users/utils/preserved-user-settings";
import {
  mapEntitlements,
  mapPageUserProfile,
  mapPublicProfileRowToPublicUserProfile,
  mapRowsToUserDoc,
  type PageUserProfileRpcRow,
  type UserPublicProfileRow,
} from "@app/common/features/users/utils/user-row-mapping";
import type {
  ConsumeUserUsageBalanceResult,
  PatchUserEntitlementsInput,
  UsageEntitlement,
} from "@app/common/features/entitlements/types";
import type { Json } from "@app/common/features/core/database/database.types";
import type { OnboardingPathDoc } from "@app/common/features/onboarding/types";
import type {
  CommonStorageModuleDeps,
  CreateResult,
} from "@app/common/features/core/database/types";
import { readDatabaseRow } from "../../core/storage/database-row-read";
import { readByIdsEffect } from "../../core/storage/read-by-ids";
import { readDatabase } from "../../core/storage/storage-read";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import { requireUserId } from "@app/common/features/core/database/database-helpers";
import { normalizeTwitterHandle } from "@app/common/features/social-media/utils/normalize-twitter-handle";
import { createUserProfileReads } from "./user-profile-reads-storage";
import { loadCurrentUserBootBundle } from "./current-user-boot-storage";
import {
  readCurrentUserMemexHandle,
  readCurrentUserProfileVersion,
  readMemexHandleAvailability,
  type CurrentUserReadDeps,
  type DatabaseQuery,
} from "./current-user-storage";
import {
  consumeUsageBalanceViaRpc,
  patchEntitlementsViaRpc,
  readEntitlement,
  readEntitlementResolution,
  type EntitlementResolution,
  type UserEntitlementsWriteDeps,
} from "./user-entitlements-storage";
import {
  findUserIdByXUserId,
  findUserIdsByXHandle,
} from "./user-x-lookup-storage";
import {
  createUserProfiles,
  updateUserProfiles,
  type NewUser,
  type UserProfileWriteDeps,
} from "./user-profile-write-storage";
import { changeUserProfile } from "./user-profile-change-storage";
import { changeUserSettings } from "./user-settings-write-storage";

type RpcClient<Data> = {
  rpc: (
    fn: string,
    args: Record<string, unknown>,
  ) => Promise<{ data: Data | null; error: unknown }> &
    DatabaseQuery<{ data: Data | null; error: unknown }>;
};

export class UsersStorage {
  private readonly profiles;

  constructor(
    private readonly deps: CommonStorageModuleDeps & {
      keepProfiles?: boolean;
    },
  ) {
    this.profiles = createUserProfileReads(deps.storage, deps);
  }

  getCurrentUserBootBundle() {
    return loadCurrentUserBootBundle({
      storage: this.deps.storage,
      mapProfile: mapPageUserProfile,
      mapPublicProfile: mapPublicProfileRowToPublicUserProfile,
    });
  }

  clearUserCache(userId?: string): void {
    this.profiles.clear(userId);
  }

  private canUseRpc(): boolean {
    return typeof (this.deps.storage as { rpc?: unknown }).rpc === "function";
  }

  private getRpcClient<Data>(): RpcClient<Data> {
    return this.deps.storage as typeof this.deps.storage & RpcClient<Data>;
  }

  private readRpc<Data>(
    fn: string,
    args: Record<string, unknown>,
  ): Effect.Effect<Data | null> {
    return readDatabase(() => this.getRpcClient<Data>().rpc(fn, args));
  }

  private getCurrentUserReadDeps(): CurrentUserReadDeps {
    return {
      storage: this.deps.storage,
      callRpc: this.canUseRpc()
        ? <Data>(fn: string, args: Record<string, unknown>) =>
            this.getRpcClient<Data>().rpc(fn, args)
        : null,
    };
  }

  getPageUserProfile(
    userId: string,
    options?: { signal?: AbortSignal },
  ): Promise<PageUserProfile | null> {
    return runBoundaryEffect(
      Effect.gen({ self: this }, function* () {
        requireUserId(userId);
        if (!this.canUseRpc()) {
          const user = yield* this.getUserEffect(userId);
          return user
            ? {
                userId: user.id,
                updated_at: user.updated_at,
                entitlements: user.entitlements ?? null,
                settings: user.settings,
                featurebaseJwtToken: user.featurebaseJwtToken,
                featurebaseSignedUp: user.featurebaseSignedUp,
                betaChannel: user.betaChannel,
                isAdmin: user.isAdmin,
                onboardingPath: user.onboardingPath,
              }
            : null;
        }

        const data = yield* this.readRpc<PageUserProfileRpcRow[]>(
          "memex_get_page_user_profile",
          {
            p_default_openrouter_model_ids: DEFAULT_AI_CHAT_SELECTED_MODEL_IDS,
          },
        );

        return mapPageUserProfile(data?.[0]);
      }),
      options,
    );
  }

  getCurrentUserProfileVersion(
    userId: string,
    options?: { signal?: AbortSignal },
  ): Promise<{
    userId: string;
    updated_at: number;
    betaChannel: boolean;
  } | null> {
    return runBoundaryEffect(
      readCurrentUserProfileVersion(this.getCurrentUserReadDeps(), userId),
      options,
    );
  }

  getCurrentUserMemexHandle(
    userId: string,
    options?: { signal?: AbortSignal },
  ): Promise<{
    userId: string;
    memexHandle: string | null;
  } | null> {
    return runBoundaryEffect(
      readCurrentUserMemexHandle(this.getCurrentUserReadDeps(), userId),
      options,
    );
  }

  getCurrentUserEntitlement(
    userId: string,
    options?: { signal?: AbortSignal },
  ): Promise<UsageEntitlement | null> {
    return runBoundaryEffect(
      Effect.gen({ self: this }, function* () {
        requireUserId(userId);
        if (!this.canUseRpc()) {
          return yield* readEntitlement(this.deps.storage, userId);
        }

        const data = yield* this.readRpc<unknown>(
          "memex_get_current_user_entitlements",
          {},
        );

        return mapEntitlements(data) ?? null;
      }),
      options,
    );
  }

  getCurrentUserSettings(
    userId: string,
    options?: { signal?: AbortSignal },
  ): Promise<UserSettings | null> {
    return runBoundaryEffect(
      Effect.gen({ self: this }, function* () {
        requireUserId(userId);
        if (!this.canUseRpc()) {
          return yield* this.readUserSettings(userId);
        }

        const data = yield* this.readRpc<unknown>(
          "memex_get_current_user_settings",
          // The default shortlist lives in the app constants, so the read
          // passes it in to join the shortlist's catalog details.
          {
            p_default_openrouter_model_ids: DEFAULT_AI_CHAT_SELECTED_MODEL_IDS,
          },
        );

        return data == null
          ? null
          : sanitizeOpenRouterApiKeyForClientSettings(
              data as Record<string, unknown> | null | undefined,
            );
      }),
      options,
    );
  }

  private readPublicProfileRow(
    userId: string,
  ): Effect.Effect<UserPublicProfileRow | null> {
    return readDatabaseRow((signal) =>
      this.deps.storage
        .from("user_public_profiles")
        .select("*")
        .eq("user_id", userId)
        .abortSignal(signal)
        .maybeSingle(),
    ).pipe(Effect.map((data) => (data as UserPublicProfileRow | null) ?? null));
  }

  private getProfileWriteDeps(): UserProfileWriteDeps {
    return {
      storage: this.deps.storage,
      clearUserCache: (userId) => this.clearUserCache(userId),
      getPublicProfileRow: (userId) => this.readPublicProfileRow(userId),
    };
  }

  private getEntitlementsWriteDeps(): UserEntitlementsWriteDeps {
    return {
      callRpc: <Row>(fn: string, args: Record<string, unknown>) =>
        this.getRpcClient<Row[]>().rpc(fn, args),
      clearUserCache: (userId) => this.clearUserCache(userId),
    };
  }

  createUser(user: NewUser): Promise<CreateResult> {
    return runBoundaryEffect(
      createUserProfiles(this.getProfileWriteDeps(), user),
    );
  }

  private writeUser(userId: string, userData: Partial<UserDoc>) {
    return updateUserProfiles(this.getProfileWriteDeps(), userId, userData);
  }

  updateUser(userId: string, userData: Partial<UserDoc>): Promise<void> {
    return runBoundaryEffect(this.writeUser(userId, userData));
  }

  /**
   * Changes the stored onboarding path. `change` can run again when another
   * write came first. Returns the path before the change, or null when the user
   * has no profile.
   */
  changeOnboardingPath(
    userId: string,
    change: (stored: Json) => OnboardingPathDoc,
  ): Effect.Effect<Json, unknown> {
    return changeUserProfile(this.getProfileWriteDeps(), userId, (stored) => ({
      onboarding_path: change(stored.onboarding_path) as unknown as Json,
    })).pipe(Effect.map((stored) => stored?.onboarding_path ?? null));
  }

  async userExists(userId: string): Promise<boolean> {
    const { data, error } = await this.deps.storage
      .from("user_profiles")
      .select("id")
      .eq("id", userId)
      .maybeSingle();
    return !!data;
  }

  async deleteUserData(userId: string): Promise<void> {
    this.clearUserCache(userId);
    const { error } = await this.deps.storage
      .from("user_profiles")
      .delete()
      .eq("id", userId);
    if (error) {
      throw error;
    }
    this.clearUserCache(userId);
  }

  getUserByEmail(email: string): Effect.Effect<UserDoc | null, unknown> {
    return Effect.gen({ self: this }, function* () {
      const { data, error } = yield* Effect.promise((signal) =>
        this.deps.storage
          .from("user_profiles")
          .select("id")
          .eq("email", email)
          .abortSignal(signal)
          .maybeSingle(),
      );
      if (error) {
        return yield* Effect.fail(
          new Error("Failed to look up a profile by its email address", {
            cause: error,
          }),
        );
      }
      return data ? yield* this.getUserEffect(data.id) : null;
    });
  }

  getUserByTwitterUserId(twitterUserId: string): Promise<UserDoc | null> {
    return runBoundaryEffect(
      Effect.gen({ self: this }, function* () {
        const normalizedTwitterUserId = twitterUserId.trim();
        if (!normalizedTwitterUserId) {
          return null;
        }

        const userId = yield* findUserIdByXUserId(
          this.deps.storage,
          normalizedTwitterUserId,
        );
        return userId ? yield* this.getUserEffect(userId) : null;
      }),
    );
  }

  getUsersByTwitterHandle(twitterHandle: string): Promise<UserDoc[]> {
    return runBoundaryEffect(
      Effect.gen({ self: this }, function* () {
        const normalizedTwitterHandle = normalizeTwitterHandle(twitterHandle);
        if (!normalizedTwitterHandle) {
          return [];
        }

        const userIds = yield* findUserIdsByXHandle(
          this.getCurrentUserReadDeps(),
          normalizedTwitterHandle,
        );
        const users = yield* Effect.forEach(
          userIds,
          (userId) => this.readUserWithPublicProfile(userId),
          { concurrency: "unbounded" },
        );

        return users.filter((user): user is UserDoc => user != null);
      }),
    );
  }

  getUserWithPublicProfile(userId: string): Promise<UserDoc | null> {
    return runBoundaryEffect(this.readUserWithPublicProfile(userId));
  }

  private readUserWithPublicProfile(
    userId: string,
  ): Effect.Effect<UserDoc | null, Error> {
    return Effect.gen({ self: this }, function* () {
      const { data, error } = yield* Effect.promise((signal) =>
        this.deps.storage
          .from("user_profiles")
          .select("*")
          .eq("id", userId)
          .abortSignal(signal)
          .maybeSingle(),
      );
      if (error) {
        console.error(
          "Failed to get user from database:",
          JSON.stringify(error, null, 2),
        );
        return yield* Effect.fail(
          new Error(
            `Failed to get user: ${error.message || error.code || JSON.stringify(error)}`,
          ),
        );
      }
      if (!data) {
        return null;
      }
      return mapRowsToUserDoc(data, yield* this.readPublicProfileRow(userId));
    });
  }

  getUserEffect(userId: string) {
    return this.profiles.readEffect(userId);
  }

  getUser(userId: string): Promise<UserDoc | null> {
    return this.profiles.read(userId);
  }

  getPublicUserProfilesByIds(
    userIds: string[],
  ): Effect.Effect<PublicUserProfile[], unknown> {
    const normalizedUserIds = [
      ...new Set(
        userIds
          .map((userId) => userId.trim())
          .filter((userId) => userId.length > 0),
      ),
    ];
    return readByIdsEffect(normalizedUserIds, (batch, signal) =>
      this.deps.storage
        .from("user_public_profiles")
        .select("*")
        .in("user_id", batch)
        .abortSignal(signal),
    ).pipe(
      Effect.map((rows) => {
        const rowsByUserId = new Map(
          (rows as UserPublicProfileRow[]).map((row) => [row.user_id, row]),
        );
        return normalizedUserIds
          .map((userId) => rowsByUserId.get(userId))
          .filter((row): row is UserPublicProfileRow => row != null)
          .map(mapPublicProfileRowToPublicUserProfile);
      }),
    );
  }

  fetchProfile(
    userId: string,
    options?: { signal?: AbortSignal },
  ): Promise<PublicUserProfile | null> {
    return runBoundaryEffect(
      Effect.gen({ self: this }, function* () {
        const normalizedUserId = userId.trim();
        if (!normalizedUserId) {
          return null;
        }

        const profile = yield* this.readPublicProfileRow(normalizedUserId);
        return profile ? mapPublicProfileRowToPublicUserProfile(profile) : null;
      }),
      options,
    );
  }

  isMemexHandleAvailable(
    params: {
      handle: string;
      currentUserId?: string | null;
    },
    options?: { signal?: AbortSignal },
  ): Promise<boolean> {
    return runBoundaryEffect(
      readMemexHandleAvailability(this.getCurrentUserReadDeps(), params),
      options,
    );
  }

  async findUserIdByApiKey(apiKey: string): Promise<string | null> {
    const normalizedApiKey = apiKey.trim();
    if (!normalizedApiKey) {
      return null;
    }

    const { data, error } = await this.deps.storage
      .from("user_profiles")
      .select("id")
      .eq("settings->mcpServer->>apiKey", normalizedApiKey)
      .limit(2);

    if (error) {
      throw error;
    }

    if (!data || data.length === 0) {
      return null;
    }

    if (data.length > 1) {
      throw new Error("API key matched multiple users");
    }

    const userId = data[0]?.id;
    return typeof userId === "string" && userId.trim().length > 0
      ? userId
      : null;
  }

  async getUserSettings(userId: string): Promise<UserSettings | null> {
    const userDoc = await this.getUser(userId);
    return userDoc?.settings ?? null;
  }

  private readUserSettings(userId: string): Effect.Effect<UserSettings | null> {
    return readDatabaseRow((signal) =>
      this.deps.storage
        .from("user_profiles")
        .select("settings")
        .eq("id", userId)
        .abortSignal(signal)
        .maybeSingle(),
    ).pipe(
      Effect.map((data) =>
        data?.settings == null
          ? null
          : hydrateUserSettingsFromStorage(
              data.settings as Record<string, unknown> | null | undefined,
            ),
      ),
    );
  }

  getUserSettingsForSettingsRoute(
    userId: string,
    options?: { signal?: AbortSignal },
  ): Promise<UserSettings | null> {
    return runBoundaryEffect(this.readUserSettings(userId), options);
  }

  setUserSettings(
    userId: string,
    settings: UserSettings,
    options?: { preserveSensitiveSettings?: boolean },
  ): Effect.Effect<boolean, unknown> {
    const preserveSettings =
      options?.preserveSensitiveSettings === false
        ? preserveHiddenOpenRouterApiKey
        : preserveSensitiveUserSettings;
    return changeUserSettings(
      this.getProfileWriteDeps(),
      userId,
      (currentSettings) =>
        preserveSettings({
          currentSettings,
          nextSettings: serializeUserSettingsForStorage(settings),
        }),
    );
  }

  /**
   * Changes only the settings that `getChanges` returns. It can run again when
   * another write came first. False when the user has no profile.
   */
  updateUserSettings(
    userId: string,
    getChanges: (current: UserSettings) => Partial<UserSettings>,
  ): Effect.Effect<boolean, unknown> {
    return changeUserSettings(
      this.getProfileWriteDeps(),
      userId,
      (currentSettings) =>
        preserveSensitiveUserSettings({
          currentSettings,
          nextSettings: serializeUserSettingsForStorage({
            ...currentSettings,
            ...getChanges(currentSettings),
          }),
        }),
    );
  }

  async getEntitlement(
    userId: string,
    options?: { signal?: AbortSignal },
  ): Promise<UsageEntitlement | null> {
    return runBoundaryEffect(
      readEntitlement(this.deps.storage, userId),
      options,
    );
  }

  async getEntitlementResolution(
    userId: string,
  ): Promise<EntitlementResolution> {
    return readEntitlementResolution(this.deps.storage, userId);
  }

  private requireEntitlementRpc() {
    return Effect.suspend(() =>
      this.canUseRpc()
        ? Effect.succeed(this.getEntitlementsWriteDeps())
        : Effect.fail(new Error("Atomic entitlement RPCs are unavailable")),
    );
  }

  consumeUsageBalanceAtomically(input: {
    userId: string;
    usageMicros: number;
    now?: number;
  }): Promise<ConsumeUserUsageBalanceResult> {
    return runBoundaryEffect(
      this.requireEntitlementRpc().pipe(
        Effect.flatMap((deps) => consumeUsageBalanceViaRpc(deps, input)),
      ),
    );
  }

  patchEntitlementAtomically(
    params: PatchUserEntitlementsInput,
  ): Promise<UsageEntitlement> {
    return runBoundaryEffect(
      this.requireEntitlementRpc().pipe(
        Effect.flatMap((deps) => patchEntitlementsViaRpc(deps, params)),
      ),
    );
  }

  async addSubscriptionUsageBalance(
    userId: string,
    usageMicros: number,
    options?: {
      currentPlanId?: PatchUserEntitlementsInput["currentPlanId"];
    },
  ): Promise<void> {
    await this.patchEntitlementAtomically({
      userId,
      usageBalanceSubscriptionMicrosDelta: usageMicros,
      status: "active",
      currentPlanId: options?.currentPlanId,
      updatedAt: Date.now(),
    });
  }

  async addPayAsYouGoUsageBalance(
    userId: string,
    usageMicros: number,
    options?: {
      currentPlanId?: PatchUserEntitlementsInput["currentPlanId"];
    },
  ): Promise<void> {
    await this.patchEntitlementAtomically({
      userId,
      usageBalancePaygMicrosDelta: usageMicros,
      currentPlanId: options?.currentPlanId,
      updatedAt: Date.now(),
    });
  }

  async setLemonSqueezyId(
    userId: string,
    lemonsqueezyId: string,
  ): Promise<void> {
    await this.patchEntitlementAtomically({
      userId,
      lemonsqueezyId,
      updatedAt: Date.now(),
    });
  }

  async setSubscriptionId(
    userId: string,
    lemonsqueezyId: string,
  ): Promise<void> {
    await this.setLemonSqueezyId(userId, lemonsqueezyId);
  }

  async cancelSubscription(userId: string): Promise<void> {
    await this.patchEntitlementAtomically({
      userId,
      status: "cancelled",
      updatedAt: Date.now(),
    });
  }
}
