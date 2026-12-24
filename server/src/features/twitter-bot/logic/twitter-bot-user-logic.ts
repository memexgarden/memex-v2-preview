import { Effect } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import type { User } from "@supabase/supabase-js";
import type { UserDoc } from "@app/common/features/users/types";
import type { UserInitializationWorkflow } from "../../core/handlers/types";
import type { TwitterBotBackendDeps, TwitterBotUserInput } from "../types";
import { call, callWrite } from "../utils/bot-effects";
import { isTwitterBotPlaceholderEmail } from "../utils/placeholder-email";

const PLACEHOLDER_EMAIL_DOMAIN = "twitter-bot.memex.garden";
const AUTH_LIST_USERS_PAGE_SIZE = 200;
const TEST_USER_EMAIL_LOCAL_PREFIX = "test_";
const TEST_USER_METADATA_MARKER_KEY = "memex_test_user";
const USER_PROFILE_RETRY_ATTEMPTS = 10;
const USER_PROFILE_RETRY_DELAY_MS = 50;

type TwitterBotUserDeps = Pick<
  TwitterBotBackendDeps,
  "storage" | "services"
> & {
  functionsTestMode: boolean;
  initializeUser: UserInitializationWorkflow["initializeUser"];
};

function getPlaceholderEmail(
  twitterUserId: string,
  functionsTestMode: boolean,
): string {
  const localPart = `x-user-${twitterUserId}`;
  const managedLocalPart = functionsTestMode
    ? `${TEST_USER_EMAIL_LOCAL_PREFIX}${localPart}`
    : localPart;
  return `${managedLocalPart}@${PLACEHOLDER_EMAIL_DOMAIN}`;
}

function isEmailAlreadyRegisteredError(error: unknown): boolean {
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
    code === "email_exists" ||
    code === "23505" ||
    message.includes("already exists") ||
    message.includes("already been registered") ||
    message.includes("already taken") ||
    message.includes("duplicate") ||
    (message.includes("email address") && message.includes("already"))
  );
}

function findAuthUserByEmail(
  deps: TwitterBotUserDeps,
  email: string,
): Effect.Effect<User | null, unknown> {
  return Effect.gen(function* () {
    let page = 1;

    while (true) {
      const { users, error } = yield* call(() =>
        deps.services.authAdmin.listUsers({
          page,
          perPage: AUTH_LIST_USERS_PAGE_SIZE,
        }),
      );
      if (error) {
        return yield* Effect.fail(error);
      }

      const matchedUser = users.find((user) => user.email === email) ?? null;
      if (matchedUser) {
        return matchedUser;
      }

      if (users.length < AUTH_LIST_USERS_PAGE_SIZE) {
        return null;
      }

      page += 1;
    }
  });
}

function waitForCreatedUserProfile(
  deps: TwitterBotUserDeps,
  userId: string,
): Effect.Effect<UserDoc | null, unknown> {
  return Effect.gen(function* () {
    for (let attempt = 0; attempt < USER_PROFILE_RETRY_ATTEMPTS; attempt += 1) {
      const createdUser = yield* call(() =>
        deps.storage.user.getUserWithPublicProfile(userId),
      );
      if (createdUser) {
        return createdUser;
      }

      if (attempt < USER_PROFILE_RETRY_ATTEMPTS - 1) {
        yield* Effect.sleep(USER_PROFILE_RETRY_DELAY_MS);
      }
    }

    return null;
  });
}

function ensurePlaceholderAuthUser(
  deps: TwitterBotUserDeps,
  params: {
    twitterUserId: string;
    twitterHandle: string;
    twitterName?: string | null;
  },
): Effect.Effect<User, unknown> {
  return Effect.gen(function* () {
    const email = getPlaceholderEmail(
      params.twitterUserId,
      deps.functionsTestMode,
    );
    const displayName =
      params.twitterName?.trim() ||
      (params.twitterHandle.trim()
        ? `@${params.twitterHandle.trim()}`
        : `X user ${params.twitterUserId}`);

    const existingUser = yield* findAuthUserByEmail(deps, email);
    if (existingUser) {
      return existingUser;
    }

    const { user, error } = yield* call(() =>
      deps.services.authAdmin.createUser({
        email,
        emailConfirm: true,
        userMetadata: {
          full_name: displayName,
          ...(deps.functionsTestMode
            ? { [TEST_USER_METADATA_MARKER_KEY]: true }
            : {}),
        },
      }),
    );

    if (error) {
      if (isEmailAlreadyRegisteredError(error)) {
        const existingAfterConflict = yield* findAuthUserByEmail(deps, email);
        if (existingAfterConflict) {
          return existingAfterConflict;
        }
      }
      return yield* Effect.fail(error);
    }
    if (!user) {
      return yield* Effect.fail(
        new Error("Failed to create Twitter bot placeholder auth user"),
      );
    }

    return user;
  });
}

function getTwitterBotUserUpdate(params: {
  twitterUserId: string;
  twitterHandle: string;
  twitterName?: string | null;
  twitterProfile?: UserDoc["twitterProfile"];
  isTwitterBotPlaceholder: boolean;
}): Partial<UserDoc> {
  const twitterProfile: NonNullable<UserDoc["twitterProfile"]> = {
    handle: params.twitterHandle,
    displayName:
      params.twitterName?.trim() || params.twitterProfile?.displayName || null,
    userId: params.twitterUserId,
    bio: params.twitterProfile?.bio ?? null,
    profilePictureUrl: params.twitterProfile?.profilePictureUrl ?? null,
  };

  return {
    twitterUserId: params.twitterUserId,
    twitterHandle: params.twitterHandle,
    twitterProfile,
    isTwitterBotPlaceholder: params.isTwitterBotPlaceholder,
  };
}

/** The steps belong together: a stop between them leaves an account without its X identity. */
function createPlaceholderUser(
  deps: TwitterBotUserDeps,
  params: TwitterBotUserInput,
): Effect.Effect<string, unknown> {
  return Effect.gen(function* () {
    const { twitterUserId, twitterHandle, twitterName } = params;
    const authUser = yield* ensurePlaceholderAuthUser(deps, params);

    yield* call(() =>
      deps.initializeUser({
        storage: deps.storage,
        services: deps.services,
        email:
          authUser.email ??
          getPlaceholderEmail(twitterUserId, deps.functionsTestMode),
        userId: authUser.id,
        now: Date.now(),
        name: twitterName?.trim() || `@${twitterHandle}`,
      }),
    );

    yield* call(() =>
      deps.storage.user.updateUser(
        authUser.id,
        getTwitterBotUserUpdate({
          twitterUserId,
          twitterHandle,
          twitterName,
          isTwitterBotPlaceholder: true,
        }),
      ),
    );

    return authUser.id;
  }).pipe(Effect.uninterruptible);
}

function getOrCreateTwitterBotUser(
  deps: TwitterBotUserDeps,
  params: TwitterBotUserInput,
): Effect.Effect<UserDoc, unknown> {
  return Effect.gen(function* () {
    const twitterUserId = params.twitterUserId.trim();
    const twitterHandle = params.twitterHandle.trim();

    if (!twitterUserId) {
      return yield* Effect.fail(new Error("Twitter user ID is required"));
    }
    if (!twitterHandle) {
      return yield* Effect.fail(new Error("Twitter handle is required"));
    }

    const existingUser = yield* resolveExistingTwitterBotUser(deps, {
      twitterUserId,
      twitterHandle,
    });
    if (existingUser) {
      return existingUser;
    }

    const userId = yield* createPlaceholderUser(deps, {
      twitterUserId,
      twitterHandle,
      twitterName: params.twitterName,
    });
    const createdUser = yield* waitForCreatedUserProfile(deps, userId);
    if (!createdUser) {
      return yield* Effect.fail(
        new Error(
          "Twitter bot user initialization did not create a user profile",
        ),
      );
    }

    return createdUser;
  });
}

function resolveExistingTwitterBotUser(
  deps: TwitterBotUserDeps,
  params: {
    twitterUserId: string;
    twitterHandle: string;
  },
): Effect.Effect<UserDoc | null, unknown> {
  return Effect.gen(function* () {
    const normalizedTwitterUserId = params.twitterUserId.trim();
    const normalizedTwitterHandle = params.twitterHandle.trim();

    if (!normalizedTwitterUserId || !normalizedTwitterHandle) {
      return null;
    }

    const existingUser = yield* call(() =>
      deps.storage.user.getUserByTwitterUserId(normalizedTwitterUserId),
    );
    if (!existingUser) {
      // Only the immutable X user id links a mention to an account. A handle
      // can be recycled or stale, so an account that only matches by handle is
      // never adopted here; its owner claims the X identity from their own
      // signed-in account instead.
      return null;
    }

    const inferredPlaceholderState =
      existingUser.isTwitterBotPlaceholder === true ||
      isTwitterBotPlaceholderEmail(existingUser.email);
    if (
      existingUser.twitterHandle !== normalizedTwitterHandle ||
      existingUser.isTwitterBotPlaceholder !== inferredPlaceholderState
    ) {
      yield* callWrite(() =>
        deps.storage.user.updateUser(
          existingUser.id,
          getTwitterBotUserUpdate({
            twitterUserId: normalizedTwitterUserId,
            twitterHandle: normalizedTwitterHandle,
            twitterProfile: existingUser.twitterProfile,
            isTwitterBotPlaceholder: inferredPlaceholderState,
          }),
        ),
      );
    }

    const refreshedUser = yield* call(() =>
      deps.storage.user.getUserWithPublicProfile(existingUser.id),
    );
    if (!refreshedUser) {
      return yield* Effect.fail(
        new Error("Twitter bot user exists but could not be reloaded"),
      );
    }
    return refreshedUser;
  });
}

export class TwitterBotUserLogic extends Logic<
  TwitterBotUserDeps,
  Record<string, never>
> {
  constructor(deps: TwitterBotUserDeps) {
    super({ deps, initialState: {} });
  }

  getOrCreate(params: TwitterBotUserInput): Effect.Effect<UserDoc, unknown> {
    return getOrCreateTwitterBotUser(this.deps, params);
  }

  resolveExisting(
    params: Pick<TwitterBotUserInput, "twitterUserId" | "twitterHandle">,
  ): Effect.Effect<UserDoc | null, unknown> {
    return resolveExistingTwitterBotUser(this.deps, params);
  }
}
