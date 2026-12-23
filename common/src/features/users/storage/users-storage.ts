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
import {
  preserveHiddenOpenRouterApiKey,
  preserveSystemSettings,
} from "@app/common/features/users/utils/preserved-user-settings";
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
import type {
  CommonStorageModuleDeps,
  CreateResult,
} from "@app/common/features/core/database/types";
import { readDatabaseRow } from "../../core/storage/database-row-read";
import { readDatabase } from "../../core/storage/storage-read";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import { requireUserId } from "@app/common/features/core/database/database-helpers";
import { normalizeTwitterHandle } from "@app/common/features/social-media/utils/normalize-twitter-handle";
import { getTwitterHandleFromPublicProfileMetadata } from "@app/common/features/core/utils/settings/public-profile-metadata";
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
  createUserProfiles,
  updateUserProfiles,
  type NewUser,
  type UserProfileWriteDeps,
} from "./user-profile-write-storage";

type XHandleLookupRpcRow = {
  user_id: string | null;
};

type RpcClient<Data> = {
  rpc: (
    fn: string,
    args: Record<string, unknown>,
  ) => Promise<{ data: Data | null; error: unknown }> &
    DatabaseQuery<{ data: Data | null; error: unknown }>;
};

export class UsersStorage {
  private readonly profiles;

  constructor(private readonly deps: CommonStorageModuleDeps) {
    this.profiles = createUserProfileReads(deps.storage);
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

  private async getPublicProfileRowsByUserIds(
    userIds: string[],
  ): Promise<Map<string, UserPublicProfileRow>> {
    if (userIds.length === 0) {
      return new Map();
    }

    const { data, error } = await this.deps.storage
      .from("user_public_profiles")
      .select("*")
      .in("user_id", userIds);

    if (error) {
      throw error;
    }

    return new Map(
      ((data ?? []) as UserPublicProfileRow[]).map((row) => [row.user_id, row]),
    );
  }

  private async findUserIdByTwitterUserId(
    twitterUserId: string,
  ): Promise<string | null> {
    const { data, error } = await this.deps.storage
      .from("user_profiles")
      .select("id")
      .eq("twitter_user_id", twitterUserId)
      .maybeSingle();

    if (error) {
      throw error;
    }

    if (!data) {
      return null;
    }

    return data.id;
  }

  private async findUserIdsByTwitterHandle(
    twitterHandle: string,
  ): Promise<string[]> {
    if (this.canUseRpc()) {
      const { data, error } = await this.getRpcClient<
        XHandleLookupRpcRow[]
      >().rpc("find_user_public_profile_ids_by_x_handle", {
        p_handle: twitterHandle,
        p_limit: 10,
      });

      if (error) {
        throw error;
      }

      return (data ?? [])
        .map((row) => row.user_id)
        .filter((userId): userId is string => typeof userId === "string");
    }

    const { data, error } = await this.deps.storage
      .from("user_public_profiles")
      .select("user_id, metadata")
      .ilike("metadata->x_com->>handle", twitterHandle)
      .limit(10);

    if (error || !data) {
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
      getPublicProfileRow: (userId) =>
        runBoundaryEffect(this.readPublicProfileRow(userId)),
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

  async getUserByEmail(email: string): Promise<UserDoc | null> {
    const { data, error } = await this.deps.storage
      .from("user_profiles")
      .select("id")
      .eq("email", email)
      .maybeSingle();

    if (error || !data) {
      return null;
    }

    return this.getUser(data.id);
  }

  async getUserByTwitterUserId(twitterUserId: string): Promise<UserDoc | null> {
    const normalizedTwitterUserId = twitterUserId.trim();
    if (!normalizedTwitterUserId) {
      return null;
    }

    const userId = await this.findUserIdByTwitterUserId(
      normalizedTwitterUserId,
    );

    return userId ? this.getUser(userId) : null;
  }

  async getUsersByTwitterHandle(twitterHandle: string): Promise<UserDoc[]> {
    const normalizedTwitterHandle = normalizeTwitterHandle(twitterHandle);
    if (!normalizedTwitterHandle) {
      return [];
    }

    const userIds = await this.findUserIdsByTwitterHandle(
      normalizedTwitterHandle,
    );
    const users = await Promise.all(
      userIds.map((userId) => this.getUserWithPublicProfile(userId)),
    );

    return users.filter((user): user is UserDoc => user != null);
  }

  async getUserWithPublicProfile(userId: string): Promise<UserDoc | null> {
    const { data, error } = await this.deps.storage
      .from("user_profiles")
      .select("*")
      .eq("id", userId)
      .maybeSingle();
    if (error) {
      console.error(
        "Failed to get user from database:",
        JSON.stringify(error, null, 2),
      );
      throw new Error(
        `Failed to get user: ${error.message || error.code || JSON.stringify(error)}`,
      );
    }
    if (!data) {
      return null;
    }
    const publicProfile = await runBoundaryEffect(
      this.readPublicProfileRow(userId),
    );
    return mapRowsToUserDoc(data, publicProfile);
  }

  getUserEffect(userId: string) {
    return this.profiles.readEffect(userId);
  }

  getUser(userId: string): Promise<UserDoc | null> {
    return this.profiles.read(userId);
  }

  async getPublicUserProfilesByIds(
    userIds: string[],
  ): Promise<PublicUserProfile[]> {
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

    const publicProfiles =
      await this.getPublicProfileRowsByUserIds(normalizedUserIds);

    return normalizedUserIds
      .map((userId) => publicProfiles.get(userId))
      .filter((row): row is UserPublicProfileRow => row != null)
      .map(mapPublicProfileRowToPublicUserProfile);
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

  async getEntitlement(userId: string): Promise<UsageEntitlement | null> {
    return runBoundaryEffect(readEntitlement(this.deps.storage, userId));
  }

  async getEntitlementResolution(
    userId: string,
  ): Promise<EntitlementResolution> {
    return readEntitlementResolution(this.deps.storage, userId);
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
