import { Effect } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import type { User } from "@supabase/supabase-js";
import type { SearchWorkflow } from "../../core/handlers/search-workflow-types";
import type { UserInitializationWorkflow } from "../../core/handlers/types";
import type { UserDoc } from "@app/common/features/users/types";
import { normalizeTwitterHandle } from "@app/common/features/social-media/utils/normalize-twitter-handle";
import { InstanceAuthError } from "../../auth/types";
import type {
  TwitterBotContentTagRow,
  TwitterBotTagRow,
} from "../storage/types";
import type {
  ClaimTwitterBotAccountInput,
  ClaimTwitterBotAccountResult,
  TwitterBotBackendDeps,
} from "../types";
import { isTwitterBotPlaceholderEmail } from "../utils/placeholder-email";

type TwitterBotClaimDeps = {
  storage: Pick<
    TwitterBotBackendDeps["storage"],
    "pageInteractions" | "searchQdrant" | "twitterBot" | "user"
  >;
  services: Pick<
    TwitterBotBackendDeps["services"],
    "authAdmin" | "backendSentry"
  >;
  initializeUser(
    input: Omit<
      Parameters<UserInitializationWorkflow["initializeUser"]>[0],
      "storage" | "services"
    >,
  ): ReturnType<UserInitializationWorkflow["initializeUser"]>;
  collectUserSearchIndexTargets(
    userId: string,
  ): ReturnType<SearchWorkflow["collectUserSearchIndexTargets"]>;
  syncDeletedUserSearchIndex(
    params: Omit<
      Parameters<SearchWorkflow["syncDeletedUserSearchIndex"]>[0],
      "deps"
    >,
  ): Promise<void>;
};

type TwitterIdentity = {
  twitterUserId: string;
  twitterHandle: string | null;
  email: string | null;
  displayName: string | null;
  bio: string | null;
  profilePictureUrl: string | null;
};

const MEMEX_PLACEHOLDER_EMAIL_DOMAIN = "memex.garden";

function normalizeString(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0
    ? value.trim()
    : null;
}

function getTwitterIdentity(user: User): TwitterIdentity | null {
  for (const identity of user.identities ?? []) {
    const identityWithProviderId = identity as typeof identity & {
      provider_id?: unknown;
    };
    const provider = normalizeString(identity.provider)?.toLowerCase();
    if (provider !== "twitter" && provider !== "x") {
      continue;
    }

    const identityData =
      identity.identity_data && typeof identity.identity_data === "object"
        ? (identity.identity_data as Record<string, unknown>)
        : {};
    const twitterUserId =
      normalizeString(identityWithProviderId.provider_id) ??
      normalizeString(identity.id) ??
      normalizeString(identityData.user_id) ??
      normalizeString(identityData.sub);
    if (!twitterUserId) {
      continue;
    }

    const twitterHandle =
      normalizeString(identityData.username) ??
      normalizeString(identityData.user_name) ??
      normalizeString(identityData.preferred_username) ??
      normalizeString(identityData.screen_name);

    return {
      twitterUserId,
      twitterHandle,
      email: normalizeString(identityData.email),
      displayName:
        normalizeString(identityData.name) ??
        normalizeString(identityData.full_name) ??
        normalizeString(identityData.display_name),
      bio:
        normalizeString(identityData.description) ??
        normalizeString(identityData.bio),
      profilePictureUrl:
        normalizeString(identityData.profile_image_url) ??
        normalizeString(identityData.avatar_url) ??
        normalizeString(identityData.picture),
    };
  }

  return null;
}

function getTwitterIdentityUserUpdate(
  identity: TwitterIdentity,
  isTwitterBotPlaceholder: boolean,
): Partial<UserDoc> {
  return {
    twitterUserId: identity.twitterUserId,
    twitterHandle: identity.twitterHandle,
    twitterProfile: {
      handle: identity.twitterHandle,
      displayName: identity.displayName,
      userId: identity.twitterUserId,
      bio: identity.bio,
      profilePictureUrl: identity.profilePictureUrl,
    },
    isTwitterBotPlaceholder,
  };
}

function isMemexPlaceholderEmail(email: string | null | undefined): boolean {
  const normalizedEmail = email?.trim().toLowerCase();
  return Boolean(
    normalizedEmail?.endsWith(`@${MEMEX_PLACEHOLDER_EMAIL_DOMAIN}`),
  );
}

function isClaimableTwitterPlaceholder(user: UserDoc): boolean {
  return (
    user.isTwitterBotPlaceholder === true ||
    isTwitterBotPlaceholderEmail(user.email)
  );
}

function getTwitterEmailUserUpdate(params: {
  authUser: User;
  currentProfile: UserDoc;
  identity: TwitterIdentity;
}): Partial<UserDoc> {
  if (!isMemexPlaceholderEmail(params.currentProfile.email)) {
    return {};
  }

  const twitterEmail =
    params.identity.email ?? normalizeString(params.authUser.email);
  if (!twitterEmail || isMemexPlaceholderEmail(twitterEmail)) {
    return {};
  }

  return { email: twitterEmail };
}

type AccountPair = { placeholderUserId: string; userId: string };

function call<A>(work: () => Promise<A>): Effect.Effect<A, unknown> {
  return Effect.tryPromise({ try: work, catch: (error) => error });
}

function getContentTagKey(link: TwitterBotContentTagRow): string {
  return `${link.content_entity_id}:${link.tag_id}`;
}

/** Owns placeholder-account migration and authenticated profile reconciliation. */
export class TwitterBotAccountClaimLogic extends Logic<
  TwitterBotClaimDeps,
  Record<string, never>
> {
  constructor(deps: TwitterBotClaimDeps) {
    super({ deps, initialState: {} });
  }

  execute(params: {
    payload: ClaimTwitterBotAccountInput;
    userId: string | null;
  }): Effect.Effect<ClaimTwitterBotAccountResult, unknown> {
    return this.claim(params).pipe(Effect.uninterruptible);
  }

  private claim({
    payload,
    userId,
  }: {
    payload: ClaimTwitterBotAccountInput;
    userId: string | null;
  }): Effect.Effect<ClaimTwitterBotAccountResult, unknown> {
    return Effect.gen({ self: this }, function* () {
      if (!userId) {
        return yield* Effect.fail(new Error("Authentication required"));
      }

      const { user, error } = yield* call(() =>
        this.deps.services.authAdmin.getUserById(userId),
      );
      if (error) {
        return yield* Effect.fail(error);
      }
      if (!user) {
        return yield* Effect.fail(new Error("Authenticated user not found"));
      }

      const currentProfile = yield* this.ensureCurrentProfile(user);
      const identity = getTwitterIdentity(user);
      if (!identity) {
        return yield* Effect.fail(
          new Error("Authenticated user has no linked Twitter identity"),
        );
      }

      const linkIdentity = call(() =>
        this.deps.storage.user.updateUser(user.id, {
          ...getTwitterIdentityUserUpdate(identity, false),
          ...getTwitterEmailUserUpdate({
            authUser: user,
            currentProfile,
            identity,
          }),
        }),
      );
      const { twitterUserId, twitterHandle } = identity;
      const expectedTwitterHandle = normalizeTwitterHandle(
        payload.expectedTwitterHandle,
      );
      if (
        expectedTwitterHandle &&
        normalizeTwitterHandle(twitterHandle) !== expectedTwitterHandle
      ) {
        yield* linkIdentity;
        return {
          claimed: false,
          twitterUserId,
          twitterHandle,
          placeholderUserId: null,
          reason: "handle-mismatch",
        };
      }

      const placeholderUser = yield* this.resolvePlaceholderUser({
        currentUserId: user.id,
        twitterUserId,
        twitterHandle,
      });
      if (!placeholderUser) {
        yield* linkIdentity;
        return {
          claimed: false,
          twitterUserId,
          twitterHandle,
          placeholderUserId: null,
        };
      }

      yield* this.moveAccount(
        { placeholderUserId: placeholderUser.id, userId: user.id },
        linkIdentity,
      );
      return {
        claimed: true,
        twitterUserId,
        twitterHandle,
        placeholderUserId: placeholderUser.id,
      };
    });
  }

  private ensureCurrentProfile(user: User): Effect.Effect<UserDoc, unknown> {
    return Effect.gen({ self: this }, function* () {
      const { storage, initializeUser } = this.deps;
      const existingProfile = yield* call(() => storage.user.getUser(user.id));
      if (existingProfile) {
        return existingProfile;
      }

      const metadata = user.user_metadata ?? {};
      yield* call(() =>
        initializeUser({
          email: user.email ?? `${user.id}@memex.garden`,
          userId: user.id,
          now: Date.now(),
          name:
            normalizeString(metadata.full_name) ??
            normalizeString(metadata.name) ??
            undefined,
          picture:
            normalizeString(metadata.avatar_url) ??
            normalizeString(metadata.picture),
        }),
      );

      const createdProfile = yield* call(() => storage.user.getUser(user.id));
      if (!createdProfile) {
        return yield* Effect.fail(
          new Error("Failed to initialize current user profile"),
        );
      }
      return createdProfile;
    });
  }

  private resolvePlaceholderUser(params: {
    currentUserId: string;
    twitterUserId: string;
    twitterHandle: string | null;
  }): Effect.Effect<UserDoc | null, unknown> {
    return Effect.gen({ self: this }, function* () {
      const { user: users } = this.deps.storage;
      const placeholderByUserId = yield* call(() =>
        users.getUserByTwitterUserId(params.twitterUserId),
      );
      if (
        placeholderByUserId &&
        placeholderByUserId.id !== params.currentUserId &&
        isClaimableTwitterPlaceholder(placeholderByUserId)
      ) {
        return placeholderByUserId;
      }

      const normalizedTwitterHandle = normalizeTwitterHandle(
        params.twitterHandle,
      );
      if (!normalizedTwitterHandle) {
        return null;
      }

      const usersByHandle = yield* call(() =>
        users.getUsersByTwitterHandle(normalizedTwitterHandle),
      );
      return (
        usersByHandle.find(
          (candidate) =>
            candidate.id !== params.currentUserId &&
            isClaimableTwitterPlaceholder(candidate) &&
            // A stored id that differs means the handle has changed hands.
            !candidate.twitterUserId,
        ) ?? null
      );
    });
  }

  /**
   * No transaction covers these writes. Until the placeholder is deleted, a
   * retry finds it and can repeat each step. So all that the user needs comes
   * before the deletion.
   */
  private moveAccount(
    accounts: AccountPair,
    linkIdentity: Effect.Effect<void, unknown>,
  ): Effect.Effect<void, unknown> {
    return Effect.gen({ self: this }, function* () {
      const { storage, collectUserSearchIndexTargets } = this.deps;
      const { placeholderUserId } = accounts;
      const tagIdMap = yield* this.copyData(accounts);

      const searchTargets = storage.searchQdrant
        ? yield* call(() => collectUserSearchIndexTargets(placeholderUserId))
        : null;
      if (searchTargets) {
        yield* this.syncSearchIndex(accounts, {
          ownedContentIds: [],
          libraryContentIds: searchTargets.libraryContentIds,
        });
      }

      yield* this.requireCompleteCopy(accounts, tagIdMap);
      yield* this.deletePlaceholder(placeholderUserId);
      // The X user id is unique, so the placeholder must release it first.
      yield* linkIdentity;
      if (searchTargets) {
        // The user has all data and a retry finds no placeholder, so a failure
        // is reported but does not fail the claim.
        yield* this.syncSearchIndex(accounts, searchTargets).pipe(
          Effect.ignore,
        );
      }
    });
  }

  private copyData(
    accounts: AccountPair,
  ): Effect.Effect<Map<string, string>, unknown> {
    return Effect.gen({ self: this }, function* () {
      const { pageInteractions, twitterBot } = this.deps.storage;
      const { placeholderUserId, userId } = accounts;
      // Read before the library, so that each entry of a mention is in it.
      const mentions = yield* twitterBot.listMentionsByUser(placeholderUserId);
      const libraryRows =
        yield* twitterBot.listPlaceholderLibraryEntries(placeholderUserId);

      const libraryIdMap = new Map<string, string>();
      const libraryIdByContentId = new Map<string, string>();
      for (const row of libraryRows) {
        const { libraryId } = yield* call(() =>
          pageInteractions.saveUserLibraryEntry({
            userId,
            contentEntityId: row.content_id,
            now: row.created_at
              ? new Date(row.created_at).getTime()
              : Date.now(),
          }),
        );
        libraryIdMap.set(row.id, libraryId);
        libraryIdByContentId.set(row.content_id, libraryId);
      }

      const contentEntityIds = [...libraryIdByContentId.keys()];
      const placeholderLinks = yield* twitterBot.listContentTags({
        userId: placeholderUserId,
        contentEntityIds,
      });
      const tagIdMap = yield* this.moveTags(accounts, placeholderLinks);
      const missingLinks = yield* this.findMissingLinks({
        userId,
        placeholderLinks,
        tagIdMap,
      });
      const newLinks = missingLinks.flatMap((link) => {
        const user_library_id = libraryIdByContentId.get(
          link.content_entity_id,
        );
        return user_library_id
          ? [{ ...link, user_id: userId, user_library_id }]
          : [];
      });
      if (newLinks.length > 0) {
        yield* twitterBot.upsertContentEntityTags(newLinks);
      }

      const mapLibraryId = (libraryId: string | null) =>
        (libraryId && libraryIdMap.get(libraryId)) || null;
      for (const mention of mentions) {
        yield* twitterBot.updateMentionOwnership({
          mentionId: mention.id,
          currentUserId: placeholderUserId,
          nextUserId: userId,
          targetUserLibraryId: mapLibraryId(mention.target_user_library_id),
          replyUserLibraryId: mapLibraryId(mention.reply_user_library_id),
        });
      }
      return tagIdMap;
    });
  }

  private moveTags(
    accounts: AccountPair,
    links: TwitterBotContentTagRow[],
  ): Effect.Effect<Map<string, string>, unknown> {
    return Effect.gen({ self: this }, function* () {
      const { twitterBot } = this.deps.storage;
      const tags = yield* twitterBot.listTags([
        ...new Set(links.map((link) => link.tag_id)),
      ]);
      const tagIdMap = new Map<string, string>();
      for (const tag of tags) {
        const nextTagId = yield* this.moveTag(accounts, tag);
        if (nextTagId) {
          tagIdMap.set(tag.id, nextTagId);
        }
      }
      return tagIdMap;
    });
  }

  private moveTag(
    { placeholderUserId, userId }: AccountPair,
    tag: TwitterBotTagRow,
  ): Effect.Effect<string | null, unknown> {
    return Effect.gen({ self: this }, function* () {
      const { twitterBot } = this.deps.storage;
      // An earlier claim moved this tag and stopped before it wrote the links.
      if (tag.user_id === userId) {
        return tag.id;
      }

      const existingTag = yield* twitterBot.findUserTag({
        userId,
        name: tag.name,
        specialType: tag.special_type,
      });
      if (existingTag) {
        return existingTag.id;
      }
      if (tag.user_id !== placeholderUserId) {
        return null;
      }

      yield* twitterBot.transferTagToUser({
        tagId: tag.id,
        currentUserId: placeholderUserId,
        nextUserId: userId,
      });
      return tag.id;
    });
  }

  /** The links that the user does not have. An unmapped tag keeps its id. */
  private findMissingLinks({
    userId,
    placeholderLinks,
    tagIdMap,
  }: {
    userId: string;
    placeholderLinks: TwitterBotContentTagRow[];
    tagIdMap: Map<string, string>;
  }): Effect.Effect<TwitterBotContentTagRow[], unknown> {
    return Effect.gen({ self: this }, function* () {
      const userLinks = yield* this.deps.storage.twitterBot.listContentTags({
        userId,
        contentEntityIds: [
          ...new Set(placeholderLinks.map((link) => link.content_entity_id)),
        ],
      });
      const missing = new Map<string, TwitterBotContentTagRow>();
      for (const link of placeholderLinks) {
        const needed = {
          content_entity_id: link.content_entity_id,
          tag_id: tagIdMap.get(link.tag_id) ?? link.tag_id,
        };
        missing.set(getContentTagKey(needed), needed);
      }
      for (const link of userLinks) {
        missing.delete(getContentTagKey(link));
      }
      return [...missing.values()];
    });
  }

  /** The bot can save for the placeholder while the claim copies its data. */
  private requireCompleteCopy(
    { placeholderUserId, userId }: AccountPair,
    tagIdMap: Map<string, string>,
  ): Effect.Effect<void, unknown> {
    return Effect.gen({ self: this }, function* () {
      const { twitterBot } = this.deps.storage;
      const mentions = yield* twitterBot.listMentionsByUser(placeholderUserId);
      const libraryRows =
        yield* twitterBot.listPlaceholderLibraryEntries(placeholderUserId);
      const contentEntityIds = libraryRows.map((row) => row.content_id);
      const savedIds = new Set(
        yield* twitterBot.listSavedContentIds({ userId, contentEntityIds }),
      );
      const missingLinks = yield* this.findMissingLinks({
        userId,
        placeholderLinks: yield* twitterBot.listContentTags({
          userId: placeholderUserId,
          contentEntityIds,
        }),
        tagIdMap,
      });
      if (
        mentions.length > 0 ||
        missingLinks.length > 0 ||
        contentEntityIds.some((id) => !savedIds.has(id))
      ) {
        return yield* Effect.fail(
          new Error("The X bot account changed during the claim"),
        );
      }
    });
  }

  /** The sign-in goes first: the database deletes all other rows with it. */
  private deletePlaceholder(
    placeholderUserId: string,
  ): Effect.Effect<void, unknown> {
    const { services, storage } = this.deps;
    return call(() => services.authAdmin.deleteUser(placeholderUserId)).pipe(
      Effect.catch((error) =>
        // A second claim of the same account has deleted it.
        error instanceof InstanceAuthError && error.status === 404
          ? Effect.void
          : Effect.fail(error),
      ),
      Effect.andThen(
        call(() => storage.user.deleteUserData(placeholderUserId)),
      ),
    );
  }

  private syncSearchIndex(
    { placeholderUserId, userId }: AccountPair,
    targets: { ownedContentIds: string[]; libraryContentIds: string[] },
  ): Effect.Effect<void, unknown> {
    const { services, syncDeletedUserSearchIndex } = this.deps;
    return call(() => syncDeletedUserSearchIndex(targets)).pipe(
      Effect.tapError((error) =>
        Effect.sync(() =>
          services.backendSentry.captureException(error, {
            context: "claim-twitter-bot-account:qdrant-sync",
            extras: {
              userId,
              placeholderUserId,
              ownedCount: targets.ownedContentIds.length,
              libraryCount: targets.libraryContentIds.length,
            },
          }),
        ),
      ),
    );
  }
}
