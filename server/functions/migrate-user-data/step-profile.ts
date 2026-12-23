import type { WrapperDeps } from "../_shared/wrapper.ts";
import type { FirestoreClientLike } from "./firestore-client.ts";
import {
  maybeGetAuthUserEmail,
  readProfileSettings,
} from "./migration-snapshot.ts";
import { addWarningToState, advancePhase } from "./migration-state.ts";
import { shouldIncludeDocByWindow, toIso } from "./time-window.ts";
import type { MigrationState } from "./types.ts";

export async function stepProfilePhase(
  deps: WrapperDeps,
  firestore: FirestoreClientLike,
  state: MigrationState,
  userId: string,
): Promise<void> {
  const legacyUid = state.legacyFirebaseUid;
  const userPath = `users/${legacyUid}`;
  const [userDoc, collectionIds, entitlementsDoc] = await Promise.all([
    firestore.getDocument(userPath),
    firestore.listCollectionIds(userPath),
    firestore.getDocument(`${userPath}/entitlements/current`),
  ]);
  const oldUser = userDoc?.data ?? {};
  const oldSettings =
    oldUser.settings && typeof oldUser.settings === "object"
      ? (oldUser.settings as Record<string, unknown>)
      : {};
  const { settings: existingSettings } = await readProfileSettings(
    deps,
    userId,
  );
  const mergedSettings = {
    ...oldSettings,
    ...existingSettings,
    legacyFirebaseUid: legacyUid,
  };
  const authEmail = await maybeGetAuthUserEmail(deps, userId);
  const profileRow = {
    id: userId,
    email:
      (typeof oldUser.email === "string" && oldUser.email) ||
      authEmail ||
      `${userId}@memex.migrated`,
    picture: typeof oldUser.picture === "string" ? oldUser.picture : null,
    featurebase_jwt_token:
      typeof oldUser.featurebaseJwtToken === "string"
        ? oldUser.featurebaseJwtToken
        : null,
    settings: mergedSettings,
    created_at: toIso(oldUser.createdAt, userDoc?.createTime),
    updated_at: toIso(oldUser.updatedAt, userDoc?.updateTime),
  };
  const publicProfileRow = {
    user_id: userId,
    display_name: typeof oldUser.name === "string" ? oldUser.name : null,
    bio: typeof oldUser.bio === "string" ? oldUser.bio : null,
    metadata: {
      x_com: {
        handle:
          typeof oldUser.twitterHandle === "string"
            ? oldUser.twitterHandle
            : null,
        display_name:
          typeof oldUser.twitterDisplayName === "string"
            ? oldUser.twitterDisplayName
            : typeof oldUser.name === "string"
              ? oldUser.name
              : null,
        user_id:
          typeof oldUser.twitterUserId === "string"
            ? oldUser.twitterUserId
            : null,
        bio:
          typeof oldUser.twitterBio === "string"
            ? oldUser.twitterBio
            : typeof oldUser.bio === "string"
              ? oldUser.bio
              : null,
        profile_picture_url:
          typeof oldUser.twitterProfilePictureUrl === "string"
            ? oldUser.twitterProfilePictureUrl
            : null,
      },
    },
    created_at: toIso(oldUser.createdAt, userDoc?.createTime),
    updated_at: toIso(oldUser.updatedAt, userDoc?.updateTime),
  };
  const shouldMigrateProfileDoc = userDoc
    ? shouldIncludeDocByWindow(state, userDoc)
    : false;
  if (!state.dryRun && (state.mode !== "delta" || shouldMigrateProfileDoc)) {
    const { error } = await deps.db.from("user_profiles").upsert(profileRow);
    if (error) throw error;

    const { error: publicProfileError } = await deps.db
      .from("user_public_profiles")
      .upsert(publicProfileRow, {
        onConflict: "user_id",
      });
    if (publicProfileError) throw publicProfileError;
  }
  state.migratedCounts.user_profiles = shouldMigrateProfileDoc ? 1 : 0;
  if (entitlementsDoc && shouldIncludeDocByWindow(state, entitlementsDoc)) {
    state.firestoreCounts.entitlements = 1;
  }
  const unknownCollections = collectionIds.filter(
    (name) =>
      ![
        "contentEntities",
        "contentSourceEntities",
        "tags",
        "tagFolders",
        "aiChatThreads",
        "promptTemplates",
        "entitlements",
        "searchIndex",
      ].includes(name),
  );
  if (unknownCollections.length > 0) {
    addWarningToState(state, {
      code: "UNKNOWN_USER_COLLECTIONS",
      message: "Found unknown user collections that were not migrated",
      details: { collections: unknownCollections },
    });
  }
  advancePhase(state, "tags");
}
