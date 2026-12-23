import {
  readDatabase,
  readStorage,
  type StorageReadOptions,
} from "@app/common/features/core/storage/storage-read";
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
  serializeUserSettingsForStorage,
} from "@app/common/features/core/utils/settings/user-settings-serialization";
import {
  preserveHiddenOpenRouterApiKey,
  preserveSystemSettings,
} from "@app/common/features/users/utils/preserved-user-settings";
import {
  mapEntitlements,
  mapPageUserProfile,
  mapPublicProfileRowToPublicUserProfile,
  mapRowsToUserDoc,
  type UserPublicProfileRow,
} from "@app/common/features/users/utils/user-row-mapping";
import type {
  ConsumeUserUsageBalanceResult,
  PatchUserEntitlementsInput,
  UsageEntitlement,
} from "@app/common/features/entitlements/types";
import type {
  CommonStorageModuleDeps,
  CreateResult,
} from "@app/common/features/core/database/types";
import { requireUserId } from "@app/common/features/core/database/database-helpers";
import { normalizeTwitterHandle } from "@app/common/features/social-media/utils/normalize-twitter-handle";
import { getTwitterHandleFromPublicProfileMetadata } from "@app/common/features/core/utils/settings/public-profile-metadata";
import { loadCurrentUserBootBundle } from "./current-user-boot-storage";
import {
  readCurrentUserSettings,
  readCurrentUserMemexHandle,
  readCurrentUserProfileVersion,
  readMemexHandleAvailability,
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
  createUserProfiles,
  updateUserProfiles,
  type NewUser,
  type UserProfileWriteDeps,
} from "./user-profile-write-storage";

type RpcClient<Data> = {
  rpc: (
    fn: string,
    args: Record<string, unknown>,
  ) => Promise<{ data: Data | null; error: unknown }>;
};

export class UsersStorage {
  private readonly userByIdCache = new Map<string, Promise<UserDoc | null>>();

  constructor(private readonly deps: CommonStorageModuleDeps) {}

  getCurrentUserBootBundle(read?: StorageReadOptions) {
    return loadCurrentUserBootBundle(
      {
        storage: this.deps.storage,
        mapProfile: mapPageUserProfile,
        mapPublicProfile: mapPublicProfileRowToPublicUserProfile,
      },
      read,
    );
  }

  clearUserCache(userId?: string): void {
    if (userId) {
      this.userByIdCache.delete(userId);
      return;
    }

    this.userByIdCache.clear();
  }

  private canUseRpc(): boolean {
    return typeof this.deps.storage.rpc === "function";
  }

  private getRpcClient<Data>(): RpcClient<Data> {
    return this.deps.storage as typeof this.deps.storage & RpcClient<Data>;
  }

  async getPageUserProfile(
    userId: string,
    read?: StorageReadOptions,
  ): Promise<PageUserProfile | null> {
    read?.signal?.throwIfAborted();
    requireUserId(userId);
    if (!this.canUseRpc()) {
      const user = await this.getUser(userId, read);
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

    const data = await readDatabase(read, () =>
      this.deps.storage.rpc("memex_get_page_user_profile", {
        p_default_openrouter_model_ids: DEFAULT_AI_CHAT_SELECTED_MODEL_IDS,
      }),
    );

    return mapPageUserProfile(data?.[0]);
  }

  getCurrentUserProfileVersion(userId: string, read?: StorageReadOptions) {
    return readCurrentUserProfileVersion(this.deps.storage, userId, read);
  }

  getCurrentUserMemexHandle(userId: string, read?: StorageReadOptions) {
    return readCurrentUserMemexHandle(this.deps.storage, userId, read);
  }

  async getCurrentUserEntitlement(
    userId: string,
    read?: StorageReadOptions,
  ): Promise<UsageEntitlement | null> {
    read?.signal?.throwIfAborted();
    requireUserId(userId);
    if (!this.canUseRpc()) {
      return this.getEntitlement(userId, read);
    }

    const data = await readDatabase(read, () =>
      this.deps.storage.rpc("memex_get_current_user_entitlements"),
    );

    return mapEntitlements(data) ?? null;
  }

  async getCurrentUserSettings(
    userId: string,
    read?: StorageReadOptions,
  ): Promise<UserSettings | null> {
    read?.signal?.throwIfAborted();
    requireUserId(userId);
    if (!this.canUseRpc()) {
      return this.getUserSettingsForSettingsRoute(userId, read);
    }

    return readCurrentUserSettings(this.deps.storage, read);
  }

  private async getPublicProfileRowByUserId(
    userId: string,
    read?: StorageReadOptions,
  ): Promise<UserPublicProfileRow | null> {
    const data = await readDatabase(read, () =>
      this.deps.storage
        .from("user_public_profiles")
        .select("*")
        .eq("user_id", userId)
        .maybeSingle(),
    );

    return (data as UserPublicProfileRow | null) ?? null;
  }

  private async getPublicProfileRowsByUserIds(
    userIds: string[],
    read?: StorageReadOptions,
  ): Promise<Map<string, UserPublicProfileRow>> {
    read?.signal?.throwIfAborted();
    if (userIds.length === 0) {
      return new Map();
    }

    const data = await readDatabase(read, () =>
      this.deps.storage
        .from("user_public_profiles")
        .select("*")
        .in("user_id", userIds),
    );

    return new Map(
      ((data ?? []) as UserPublicProfileRow[]).map((row) => [row.user_id, row]),
    );
  }

  private async findUserIdByTwitterUserId(
    twitterUserId: string,
    read?: StorageReadOptions,
  ): Promise<string | null> {
    const data = await readDatabase(read, () =>
      this.deps.storage
        .from("user_profiles")
        .select("id")
        .eq("twitter_user_id", twitterUserId)
        .maybeSingle(),
    );

    if (!data) {
      return null;
    }

    return data.id;
  }

  private async findUserIdsByTwitterHandle(
    twitterHandle: string,
    read?: StorageReadOptions,
  ): Promise<string[]> {
    read?.signal?.throwIfAborted();
    if (this.canUseRpc()) {
      const data = await readDatabase(read, () =>
        this.deps.storage.rpc("find_user_public_profile_ids_by_x_handle", {
          p_handle: twitterHandle,
          p_limit: 10,
        }),
      );

      return (data ?? [])
        .map((row) => row.user_id)
        .filter((userId): userId is string => typeof userId === "string");
    }

    const data = await readDatabase(read, () =>
      this.deps.storage
        .from("user_public_profiles")
        .select("user_id, metadata")
        .ilike("metadata->x_com->>handle", twitterHandle)
        .limit(10),
    );
    if (!data) {
      return [];
    }

    return (data as Array<{ user_id: string; metadata: unknown }>)
      .filter(
        (row) =>
          getTwitterHandleFromPublicProfileMetadata(row.metadata) ===
          twitterHandle,
      )
      .map((row) => row.user_id);
  }

  private getProfileWriteDeps(): UserProfileWriteDeps {
    return {
      storage: this.deps.storage,
      clearUserCache: (userId) => this.clearUserCache(userId),
      getPublicProfileRow: (userId) => this.getPublicProfileRowByUserId(userId),
    };
  }

  private getEntitlementsWriteDeps(): UserEntitlementsWriteDeps {
    return {
      callRpc: <Row>(fn: string, args: Record<string, unknown>) =>
        this.getRpcClient<Row[]>().rpc(fn, args),
      clearUserCache: (userId) => this.clearUserCache(userId),
    };
  }

  async createUser(user: NewUser): Promise<CreateResult> {
    return createUserProfiles(this.getProfileWriteDeps(), user);
  }

  async updateUser(userId: string, userData: Partial<UserDoc>): Promise<void> {
    await updateUserProfiles(this.getProfileWriteDeps(), userId, userData);
  }

  async userExists(
    userId: string,
    read?: StorageReadOptions,
  ): Promise<boolean> {
    const data = await readDatabase(read, () =>
      this.deps.storage
        .from("user_profiles")
        .select("id")
        .eq("id", userId)
        .maybeSingle(),
    );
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

  async getUserByEmail(
    email: string,
    read?: StorageReadOptions,
  ): Promise<UserDoc | null> {
    const data = await readDatabase(read, () =>
      this.deps.storage
        .from("user_profiles")
        .select("id")
        .eq("email", email)
        .maybeSingle(),
    );
    if (!data) {
      return null;
    }

    return this.getUser(data.id, read);
  }

  async getUserByTwitterUserId(
    twitterUserId: string,
    read?: StorageReadOptions,
  ): Promise<UserDoc | null> {
    read?.signal?.throwIfAborted();
    const normalizedTwitterUserId = twitterUserId.trim();
    if (!normalizedTwitterUserId) {
      return null;
    }

    const userId = await this.findUserIdByTwitterUserId(
      normalizedTwitterUserId,
      read,
    );

    return userId ? this.getUser(userId, read) : null;
  }

  async getUsersByTwitterHandle(
    twitterHandle: string,
    read?: StorageReadOptions,
  ): Promise<UserDoc[]> {
    read?.signal?.throwIfAborted();
    const normalizedTwitterHandle = normalizeTwitterHandle(twitterHandle);
    if (!normalizedTwitterHandle) {
      return [];
    }

    const userIds = await this.findUserIdsByTwitterHandle(
      normalizedTwitterHandle,
      read,
    );
    const users = await Promise.all(
      userIds.map((userId) => this.getUserWithPublicProfile(userId, read)),
    );

    return users.filter((user): user is UserDoc => user != null);
  }

  private async readUserRow(userId: string, read?: StorageReadOptions) {
    const { data, error } = await readStorage(read, () =>
      this.deps.storage
        .from("user_profiles")
        .select("*")
        .eq("id", userId)
        .maybeSingle(),
    );
    if (error) {
      console.error(
        "Failed to get user from database:",
        JSON.stringify(error, null, 2),
      );
      throw new Error(
        `Failed to get user: ${error.message || error.code || JSON.stringify(error)}`,
        { cause: error },
      );
    }
    return data;
  }

  async getUserWithPublicProfile(
    userId: string,
    read?: StorageReadOptions,
  ): Promise<UserDoc | null> {
    const data = await this.readUserRow(userId, read);
    if (!data) {
      return null;
    }
    const publicProfile = await this.getPublicProfileRowByUserId(userId, read);
    return mapRowsToUserDoc(data, publicProfile);
  }

  async getUser(
    userId: string,
    read?: StorageReadOptions,
  ): Promise<UserDoc | null> {
    read?.signal?.throwIfAborted();
    const cachedUser = this.userByIdCache.get(userId);
    if (cachedUser) {
      return readStorage(read, () => cachedUser);
    }

    // A cancellable miss must not own the shared promise or evict a later read.
    if (read?.signal) return this.getUserUncached(userId, read);
    const userPromise = this.getUserUncached(userId)
      .then((user) => {
        if (!user && this.userByIdCache.get(userId) === userPromise) {
          this.clearUserCache(userId);
        }
        return user;
      })
      .catch((error) => {
        if (this.userByIdCache.get(userId) === userPromise)
          this.clearUserCache(userId);
        throw error;
      });
    this.userByIdCache.set(userId, userPromise);
    return userPromise;
  }

  private async getUserUncached(
    userId: string,
    read?: StorageReadOptions,
  ): Promise<UserDoc | null> {
    const data = await this.readUserRow(userId, read);
    if (!data) {
      return null;
    }
    return mapRowsToUserDoc(data);
  }

  async getPublicUserProfilesByIds(
    userIds: string[],
    read?: StorageReadOptions,
  ): Promise<PublicUserProfile[]> {
    read?.signal?.throwIfAborted();
    const normalizedUserIds = [
      ...new Set(
        userIds
          .map((userId) => userId.trim())
          .filter((userId) => userId.length > 0),
      ),
    ];

    if (normalizedUserIds.length === 0) {
      return [];
    }

    const publicProfiles = await this.getPublicProfileRowsByUserIds(
      normalizedUserIds,
      read,
    );

    return normalizedUserIds
      .map((userId) => publicProfiles.get(userId))
      .filter((row): row is UserPublicProfileRow => row != null)
      .map(mapPublicProfileRowToPublicUserProfile);
  }

  async fetchProfile(
    userId: string,
    read?: StorageReadOptions,
  ): Promise<PublicUserProfile | null> {
    read?.signal?.throwIfAborted();
    const normalizedUserId = userId.trim();
    if (!normalizedUserId) {
      return null;
    }

    const profile = await this.getPublicProfileRowByUserId(
      normalizedUserId,
      read,
    );
    return profile ? mapPublicProfileRowToPublicUserProfile(profile) : null;
  }

  async isMemexHandleAvailable(
    params: {
      handle: string;
      currentUserId?: string | null;
    },
    read?: StorageReadOptions,
  ): Promise<boolean> {
    return readMemexHandleAvailability(this.deps.storage, params, read);
  }

  async findUserIdByApiKey(
    apiKey: string,
    read?: StorageReadOptions,
  ): Promise<string | null> {
    read?.signal?.throwIfAborted();
    const normalizedApiKey = apiKey.trim();
    if (!normalizedApiKey) {
      return null;
    }

    const data = await readDatabase(read, () =>
      this.deps.storage
        .from("user_profiles")
        .select("id")
        .eq("settings->mcpServer->>apiKey", normalizedApiKey)
        .limit(2),
    );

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

  async getUserSettings(
    userId: string,
    read?: StorageReadOptions,
  ): Promise<UserSettings | null> {
    read?.signal?.throwIfAborted();
    const userDoc = await this.getUser(userId, read);
    return userDoc?.settings ?? null;
  }

  async getUserSettingsForSettingsRoute(
    userId: string,
    read?: StorageReadOptions,
  ): Promise<UserSettings | null> {
    const data = await readDatabase(read, () =>
      this.deps.storage
        .from("user_profiles")
        .select("settings")
        .eq("id", userId)
        .maybeSingle(),
    );

    return data?.settings == null
      ? null
      : hydrateUserSettingsFromStorage(
          data.settings as Record<string, unknown> | null | undefined,
        );
  }

  async setUserSettings(
    userId: string,
    settings: UserSettings,
    options?: { preserveSensitiveSettings?: boolean },
  ): Promise<void> {
    const currentSettings = (await this.getUserSettingsForSettingsRoute(
      userId,
    )) as Record<string, unknown> | null;
    const serializedSettings = serializeUserSettingsForStorage(settings);
    const nextSettings =
      options?.preserveSensitiveSettings === false
        ? preserveHiddenOpenRouterApiKey({
            currentSettings,
            nextSettings: serializedSettings,
          })
        : preserveSensitiveUserSettings({
            currentSettings,
            nextSettings: serializedSettings,
          });

    await this.updateUser(userId, {
      settings: preserveSystemSettings({
        currentSettings,
        nextSettings,
      }) as unknown as UserSettings,
    });
  }

  async updateUserSettings(
    userId: string,
    settings: Partial<UserSettings>,
  ): Promise<void> {
    const currentSettings = await this.getUserSettingsForSettingsRoute(userId);
    const newSettings = preserveSystemSettings({
      currentSettings: currentSettings as Record<string, unknown> | null,
      nextSettings: preserveSensitiveUserSettings({
        currentSettings: currentSettings as Record<string, unknown> | null,
        nextSettings: serializeUserSettingsForStorage({
          ...(currentSettings || {}),
          ...settings,
        } as UserSettings),
      }),
    });
    await this.updateUser(userId, {
      settings: newSettings as unknown as UserSettings,
    });
  }

  async getEntitlement(
    userId: string,
    read?: StorageReadOptions,
  ): Promise<UsageEntitlement | null> {
    return readEntitlement(this.deps.storage, userId, read);
  }

  async getEntitlementResolution(
    userId: string,
    read?: StorageReadOptions,
  ): Promise<EntitlementResolution> {
    return readEntitlementResolution(this.deps.storage, userId, read);
  }

  async consumeUsageBalanceAtomically(input: {
    userId: string;
    usageMicros: number;
    now?: number;
  }): Promise<ConsumeUserUsageBalanceResult> {
    if (!this.canUseRpc()) {
      throw new Error("Atomic entitlement RPCs are unavailable");
    }

    return consumeUsageBalanceViaRpc(this.getEntitlementsWriteDeps(), input);
  }

  async patchEntitlementAtomically(
    params: PatchUserEntitlementsInput,
  ): Promise<UsageEntitlement> {
    if (!this.canUseRpc()) {
      throw new Error("Atomic entitlement RPCs are unavailable");
    }

    return patchEntitlementsViaRpc(this.getEntitlementsWriteDeps(), params);
  }

  async updateEntitlement(
    userId: string,
    entitlement: Partial<UsageEntitlement>,
  ): Promise<void> {
    const currentEntitlement = await this.getEntitlement(userId);
    const newEntitlement = {
      ...(currentEntitlement || {}),
      ...entitlement,
    } as UsageEntitlement;
    await this.updateUser(userId, { entitlements: newEntitlement });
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
