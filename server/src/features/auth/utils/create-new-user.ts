import { Effect } from "effect";
import { isEmulator } from "../../core/utils/env";
import { UserDoc } from "@app/common/features/users/types";
import {
  SPECIAL_TAG_TYPES,
  SPECIAL_TAG_TYPE_TO_NAME,
} from "@app/common/features/content-tags/types";
import { DEFAULT_SPACE_BETWEEN } from "@app/common/features/core/utils/item-ordering";
import { generateUUID } from "@app/common/features/core/utils/generate-uuid";
import { createInitialOnboardingPath } from "@app/common/features/core/utils/onboarding/onboarding-path";
import {
  BackendStorageModules,
  BackendServicesModules,
} from "../../core/types";
import type { User } from "@supabase/supabase-js";
import { getPublicAssetUrl } from "~/features/core/utils/image-url";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import type { InitializeUserInput } from "../types";
import { NEW_USER_TRIAL_USAGE_BALANCE_MICROS } from "@app/common/features/usage-pricing/types";
import {
  generateOptionalFeaturebaseJWT,
  normalizeDisplayName,
  registerFeaturebaseContact,
  runXProfileSetup,
  trackSupplementalSignupTask,
} from "./signup-follow-up";

const ROOT_FOLDER_NAME = "Root";
const AVATAR_ASSET_BASE_PATH = "images/avatars/memex";

const attempt = <A>(run: () => Promise<A>): Effect.Effect<A, unknown> =>
  Effect.tryPromise({ try: run, catch: (error) => error });

const getDefaultEntitlements = (now: number): UserDoc["entitlements"] => ({
  createdAt: now,
  updatedAt: now,
  status: "active",
  usageBalancePaygMicros: NEW_USER_TRIAL_USAGE_BALANCE_MICROS,
  usageBalanceSubscriptionMicros: 0,
});

const hasExistingEntitlements = (value: unknown): boolean => {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }
  return Object.keys(value as Record<string, unknown>).length > 0;
};

function normalizeRemoteAvatarUrl(value: string | null): string | null {
  const trimmedValue = value?.trim();
  if (!trimmedValue) {
    return null;
  }

  try {
    const url = new URL(trimmedValue);
    return url.protocol === "http:" || url.protocol === "https:"
      ? url.toString()
      : null;
  } catch {
    return null;
  }
}

function storeRemoteSignupAvatar(params: {
  service: BackendServicesModules["auth"];
  storage: BackendStorageModules["auth"];
  runtimeConfig: BackendServicesModules["runtimeConfig"];
  userId: string;
  picture: string | null;
}): Effect.Effect<string | null, unknown> {
  const remoteAvatarUrl = normalizeRemoteAvatarUrl(params.picture);
  if (!remoteAvatarUrl) {
    return Effect.succeed(null);
  }

  return Effect.gen(function* () {
    const { bytes, contentType } =
      yield* params.service.fetchSignupAvatar(remoteAvatarUrl);

    const assetPath = `${AVATAR_ASSET_BASE_PATH}/${params.userId}/avatar`;
    yield* params.storage.uploadSignupAvatar({
      assetPath,
      bytes,
      contentType,
    });

    return yield* Effect.try({
      try: () =>
        getPublicAssetUrl(
          {
            path: assetPath,
            profile: "original",
          },
          params.runtimeConfig,
        ),
      catch: (error) => error,
    });
  });
}

const isEmailAlreadyRegisteredError = (error: unknown): boolean => {
  if (!error || typeof error !== "object") {
    return false;
  }
  const errorObj = error as {
    message?: unknown;
    details?: unknown;
    hint?: unknown;
    code?: unknown;
  };
  const message =
    `${errorObj.message ?? ""} ${errorObj.details ?? ""} ${errorObj.hint ?? ""}`.toLowerCase();
  const code = String(errorObj.code ?? "").toLowerCase();
  return (
    code === "23505" ||
    message.includes("already exists") ||
    message.includes("already been registered") ||
    message.includes("already taken") ||
    message.includes("duplicate") ||
    message.includes("unique") ||
    (message.includes("email address") && message.includes("already"))
  );
};

/** The text of a database error can hold the email address. The code cannot. */
const databaseErrorCode = (error: unknown): string => {
  const { code, cause } = (error ?? {}) as { code?: unknown; cause?: unknown };
  if (typeof code === "string" && /^[A-Z0-9]{5,8}$/.test(code)) return code;
  return cause ? databaseErrorCode(cause) : "unknown";
};

const hasEmailAlreadyRegisteredProfile = (
  storage: InitializeUserInput["storage"],
  email: string,
  currentUserId: string,
): Effect.Effect<boolean, unknown> =>
  storage.user
    .getUserByEmail(email)
    .pipe(
      Effect.map(
        (existingUser) => !!existingUser && existingUser.id !== currentUserId,
      ),
    );

const wrapError = (err: unknown, context: string): Error => {
  if (err instanceof Error) return err;
  if (err && typeof err === "object") {
    const e = err as Record<string, unknown>;
    return new Error(`${context}: ${e.message || e.code || JSON.stringify(e)}`);
  }
  return new Error(`${context}: ${String(err)}`);
};

function createDefaultTagPickerStructure(
  authStorage: BackendStorageModules["auth"],
  userId: string,
  now: number,
): Effect.Effect<void, unknown> {
  const nowIso = new Date(now).toISOString();
  const rootFolderId = generateUUID();
  const specialTagRows = SPECIAL_TAG_TYPES.map((specialType) => ({
    id: generateUUID(),
    user_id: userId,
    name: SPECIAL_TAG_TYPE_TO_NAME[specialType],
    special_type: specialType,
    created_at: nowIso,
    updated_at: nowIso,
  }));

  return authStorage.createDefaultTagPickerStructure({
    tags: specialTagRows,
    folders: [
      {
        id: rootFolderId,
        user_id: userId,
        name: ROOT_FOLDER_NAME,
        parent_id: null,
        members: specialTagRows.map((tag, index) => ({
          id: tag.id,
          type: "tag",
          position: DEFAULT_SPACE_BETWEEN * (index + 1),
        })),
        created_at: nowIso,
        updated_at: nowIso,
      },
    ],
  });
}

function createAuthUser({
  services,
  email,
  name,
  picture,
  password,
}: InitializeUserInput): Effect.Effect<User, unknown> {
  return Effect.gen(function* () {
    const { user, error } = yield* attempt(() =>
      services.authAdmin.createUser({
        email,
        emailConfirm: true,
        userMetadata: {
          full_name: name,
          avatar_url: picture,
        },
        password,
      }),
    );
    if (error) {
      console.error("Failed to create user", error);
      return yield* Effect.fail(
        isEmailAlreadyRegisteredError(error)
          ? new Error("This email address has already been registered.")
          : wrapError(error, "createUser failed"),
      );
    }
    if (!user) return yield* Effect.fail(new Error("Creation failed"));
    return user;
  });
}

function findAuthUser({
  services,
  email,
  userId,
}: InitializeUserInput): Effect.Effect<User | null, unknown> {
  return Effect.gen(function* () {
    if (userId) {
      const { user, error } = yield* attempt(() =>
        services.authAdmin.getUserById(userId),
      );
      if (error)
        return yield* Effect.fail(wrapError(error, "getUserById failed"));
      if (!user) return yield* Effect.fail(new Error("User not found"));
      return user;
    }
    // The auth admin API doesn't have a direct "getUserByEmail" for admin in the same way,
    // but we can list users or just try to create/get
    const { users, error } = yield* attempt(() =>
      services.authAdmin.listUsers(),
    );
    if (error) return yield* Effect.fail(wrapError(error, "listUsers failed"));
    return users.find((u) => u.email === email) ?? null;
  });
}

function updateAuthUserMetadata(
  user: User,
  { services, name, picture }: InitializeUserInput,
): Effect.Effect<User, unknown> {
  const metadata = user.user_metadata ?? {};
  if (
    !(name && metadata.full_name !== name) &&
    !(picture && metadata.avatar_url !== picture)
  ) {
    return Effect.succeed(user);
  }
  return Effect.gen(function* () {
    const { user: updatedAuthUser, error } = yield* attempt(() =>
      services.authAdmin.updateUserById(user.id, {
        user_metadata: {
          ...metadata,
          full_name: name ?? metadata.full_name,
          avatar_url: picture ?? metadata.avatar_url,
        },
      }),
    );
    if (error)
      return yield* Effect.fail(wrapError(error, "updateUserById failed"));
    if (!updatedAuthUser) return yield* Effect.fail(new Error("Update failed"));
    return updatedAuthUser;
  });
}

function findOrCreateAuthUser(
  input: InitializeUserInput,
): Effect.Effect<User, unknown> {
  return Effect.gen(function* () {
    const existingAuthUser = yield* findAuthUser(input).pipe(
      Effect.flatMap((user) =>
        user ? updateAuthUserMetadata(user, input) : Effect.succeed(null),
      ),
      Effect.catch((error) => {
        console.error("Failed to get or create user", error);
        return Effect.fail(wrapError(error, "Auth operation failed"));
      }),
    );
    return existingAuthUser ?? (yield* createAuthUser(input));
  });
}

function createProfile({
  input,
  userId,
  name,
  remotePicture,
}: {
  input: InitializeUserInput;
  userId: string;
  name: string | null;
  remotePicture: string | null;
}): Effect.Effect<boolean, unknown> {
  return Effect.gen(function* () {
    const { storage, services, email, now } = input;
    const picture = yield* storeRemoteSignupAvatar({
      service: services.auth,
      storage: storage.auth,
      runtimeConfig: services.runtimeConfig,
      userId,
      picture: remotePicture,
    }).pipe(
      Effect.map((storedPicture) => storedPicture ?? remotePicture),
      Effect.catch((avatarError) => {
        console.error(
          "Failed to store signup avatar; using provider avatar URL:",
          avatarError,
        );
        return Effect.succeed(remotePicture);
      }),
    );

    const featurebaseJwtToken = isEmulator()
      ? null
      : generateOptionalFeaturebaseJWT(userId, email, name, picture);

    const isCreated = yield* attempt(() =>
      storage.user.createUser({
        id: userId,
        email,
        name,
        picture,
        featurebaseJwtToken,
        entitlements: getDefaultEntitlements(now),
        onboardingPath: createInitialOnboardingPath({
          now: new Date(now).toISOString(),
          platform: "desktop",
          userId,
        }),
        likelyTimeZone: input.likelyTimeZone,
        likelyTimeZoneSource: input.likelyTimeZoneSource,
        signupIpAddress: input.signupIpAddress,
        signupIpAddressSource: input.signupIpAddressSource,
        isTwitterBotPlaceholder: input.isClaimablePlaceholder === true,
        now,
      }),
    ).pipe(
      Effect.andThen(
        createDefaultTagPickerStructure(storage.auth, userId, now),
      ),
      Effect.as(true),
      Effect.catch((createUserError) =>
        recoverProfileCreation({ storage, email, userId, createUserError }),
      ),
    );
    if (!isCreated) return false;

    // Only a server that signs Featurebase tokens uses Featurebase:
    // not the emulator, not a self-hosted server.
    if (featurebaseJwtToken != null) {
      trackSupplementalSignupTask({
        backgroundTaskTracker: input.backgroundTaskTracker,
        contextLabel: "Register the new user with Featurebase",
        payload: { userId },
        promise: runBoundaryEffect(
          registerFeaturebaseContact({
            services,
            storage,
            userId,
            email,
            name,
            picture,
          }),
        ),
      });
    }

    // Airtable sync path intentionally disabled for now while the integration
    // is non-functional in local emulator flows.
    // if (isEmulator()) {
    //     await services.airtable
    //         .createOrUpdateUser({
    //             email,
    //             name: finalName,
    //             type: ['New User'],
    //             memexUserId: finalUserId,
    //         })
    //         .catch((error) => {
    //             console.error('Failed to update Airtable user:', error)
    //         })
    // }
    return true;
  });
}

/** False when a concurrent sign-up of the same user made the profile first. */
function recoverProfileCreation({
  storage,
  email,
  userId,
  createUserError,
}: {
  storage: InitializeUserInput["storage"];
  email: string;
  userId: string;
  createUserError: unknown;
}): Effect.Effect<boolean, unknown> {
  const fail = (lookupError?: unknown) => {
    console.error("Failed during new-user initialization storage setup:", {
      profileErrorCode: databaseErrorCode(createUserError),
      ...(lookupError
        ? { lookupErrorCode: databaseErrorCode(lookupError) }
        : {}),
    });
    return Effect.fail(
      new Error("Memex could not set up the account. Try again."),
    );
  };

  return Effect.gen(function* () {
    const isEmailTaken = yield* hasEmailAlreadyRegisteredProfile(
      storage,
      email,
      userId,
    ).pipe(Effect.catch(fail));
    if (isEmailTaken) {
      return yield* Effect.fail(
        new Error("This email address has already been registered."),
      );
    }

    if (isEmailAlreadyRegisteredError(createUserError)) {
      const initializedUser = yield* storage.user
        .getUserEffect(userId)
        .pipe(Effect.catch(fail));
      if (initializedUser) return false;
    }
    return yield* fail();
  });
}

function updateExistingProfile({
  input,
  userId: finalUserId,
  name: finalName,
  picture: finalPicture,
}: {
  input: InitializeUserInput;
  userId: string;
  name: string | null;
  picture: string | null;
}): Effect.Effect<void, unknown> {
  return Effect.gen(function* () {
    const { storage, email, now, isClaimablePlaceholder } = input;
    const profileRow = yield* storage.auth
      .getUserInitializationProfile(finalUserId)
      .pipe(
        Effect.mapError((error) =>
          wrapError(error, "Failed to inspect user entitlements"),
        ),
      );
    const hydratedProfile = yield* storage.user.getUserEffect(finalUserId);

    const updates: Partial<UserDoc> = {};

    if (profileRow?.email !== email) {
      updates.email = email;
    }

    if (!hasExistingEntitlements(profileRow?.entitlements)) {
      updates.entitlements = getDefaultEntitlements(now);
    }

    if (hydratedProfile?.onboardingPath == null) {
      updates.onboardingPath = createInitialOnboardingPath({
        now: new Date(now).toISOString(),
        platform: "desktop",
        userId: finalUserId,
      });
    }

    const rawExistingName =
      typeof hydratedProfile?.name === "string"
        ? hydratedProfile.name.trim()
        : "";
    if (rawExistingName !== finalName) {
      updates.name = finalName;
    }

    if (profileRow?.picture !== finalPicture) {
      updates.picture = finalPicture;
    }

    if (
      hydratedProfile?.isTwitterBotPlaceholder === true &&
      isClaimablePlaceholder !== true
    ) {
      updates.isTwitterBotPlaceholder = false;
    }

    const existingFeaturebaseJwtToken =
      typeof profileRow?.featurebase_jwt_token === "string"
        ? profileRow.featurebase_jwt_token.trim()
        : "";
    const featurebaseJwtToken = generateOptionalFeaturebaseJWT(
      finalUserId,
      email,
      finalName,
      finalPicture,
    );
    if (!existingFeaturebaseJwtToken && !isEmulator() && featurebaseJwtToken) {
      updates.featurebaseJwtToken = featurebaseJwtToken;
    }

    if (Object.keys(updates).length > 0) {
      yield* attempt(() => storage.user.updateUser(finalUserId, updates)).pipe(
        Effect.catch((updateUserError) => {
          console.error(
            "Failed during existing-user initialization update:",
            updateUserError,
          );
          return Effect.fail(
            wrapError(
              updateUserError,
              "updateUser failed during initialization",
            ),
          );
        }),
      );
    }
  });
}

/**
 * Makes or updates the account of a sign-in user. An interruption waits for the
 * end: a profile without its default tags is not repaired by a later sign-in.
 */
export function initializeUserEffect(
  input: InitializeUserInput,
): Effect.Effect<User, unknown> {
  return Effect.gen(function* () {
    const { storage, email, now } = input;
    const user = yield* findOrCreateAuthUser(input);

    const userId = user.id;
    const metadata = user.user_metadata ?? {};
    const name = normalizeDisplayName(
      input.name ?? metadata.full_name ?? metadata.name,
    );
    const picture =
      input.picture ?? metadata.avatar_url ?? metadata.picture ?? null;

    const existingUser = yield* storage.user
      .getUserEffect(userId)
      .pipe(
        Effect.tapError((error) =>
          Effect.sync(() => console.error("Failed to get user:", error)),
        ),
      );

    if (existingUser) {
      yield* updateExistingProfile({ input, userId, name, picture });
    } else {
      const isCreated = yield* createProfile({
        input,
        userId,
        name,
        remotePicture: picture,
      });
      if (!isCreated) return user;
    }

    const initializedProfile = yield* storage.user.getUserEffect(userId);
    if (!initializedProfile) {
      return yield* Effect.fail(
        new Error("User profile is unavailable after initialization"),
      );
    }
    yield* attempt(() =>
      input.grantV1Subscriber({
        userId,
        email,
        entitlements: initializedProfile.entitlements,
        now,
      }),
    );

    yield* runXProfileSetup({
      userId,
      xProfileSetup: input.xProfileSetup,
      backgroundTaskTracker: input.backgroundTaskTracker,
    });

    return user;
  }).pipe(Effect.uninterruptible);
}

/** The Promise contract of the X bot, the agent sign-up and the handlers. */
export function initializeUser(input: InitializeUserInput): Promise<User> {
  return runBoundaryEffect(initializeUserEffect(input));
}
