// Rows built from untyped Firestore documents are cast to the insert type of
// their table at each write; Postgres checks the columns.
import type { TablesInsert } from "@app/common/features/core/database/database.types.ts";
import type { WrapperDeps } from "../_shared/wrapper.ts";
import {
  mapFolderIdDeterministic,
  mapTagIdDeterministic,
} from "./deterministic-ids.ts";
import type { FirestoreClientLike } from "./firestore-client.ts";
import { advancePhase } from "./migration-state.ts";
import { shouldIncludeDocByWindow, toIso } from "./time-window.ts";
import type { MigrationState } from "./types.ts";

export async function stepTagsPhase(
  deps: WrapperDeps,
  firestore: FirestoreClientLike,
  state: MigrationState,
  userId: string,
  pageSize: number,
): Promise<void> {
  const page = await firestore.listCollectionDocsPage(
    `users/${state.legacyFirebaseUid}/tags`,
    {
      pageSize,
      pageToken: state.cursors?.tags ?? null,
    },
  );
  const rows: Array<Record<string, unknown>> = [];
  const docsToMigrate = page.docs.filter((tagDoc) =>
    shouldIncludeDocByWindow(state, tagDoc),
  );
  for (const tagDoc of docsToMigrate) {
    const tagData = tagDoc.data;
    rows.push({
      id: await mapTagIdDeterministic(userId, tagDoc.id),
      user_id: userId,
      name: typeof tagData.name === "string" ? tagData.name : tagDoc.id,
      created_at: toIso(tagData.createdAt, tagDoc.createTime),
      updated_at: toIso(tagData.updatedAt, tagDoc.updateTime),
    });
  }
  if (!state.dryRun && rows.length > 0) {
    const { error } = await deps.db
      .from("user_tags")
      .upsert(rows as TablesInsert<"user_tags">[]);
    if (error) throw error;
  }
  state.firestoreCounts.tags += docsToMigrate.length;
  state.migratedCounts.user_tags += rows.length;
  state.cursors = { ...state.cursors, tags: page.nextPageToken };
  if (!page.nextPageToken) {
    advancePhase(state, "folders");
  }
}

export async function stepFoldersPhase(
  deps: WrapperDeps,
  firestore: FirestoreClientLike,
  state: MigrationState,
  userId: string,
  pageSize: number,
): Promise<void> {
  const page = await firestore.listCollectionDocsPage(
    `users/${state.legacyFirebaseUid}/tagFolders`,
    {
      pageSize,
      pageToken: state.cursors?.folders ?? null,
    },
  );
  const userFolderRows: Record<string, unknown>[] = [];
  let migratedFolderCount = 0;
  for (const folderDoc of page.docs) {
    const folderData = folderDoc.data;
    const memberDocs = await firestore.listCollectionDocs(
      `users/${state.legacyFirebaseUid}/tagFolders/${folderDoc.id}/folderMembers`,
    );
    const includeByParentTimestamp = shouldIncludeDocByWindow(state, folderDoc);
    const includeByChildTimestamp =
      state.mode === "delta" &&
      memberDocs.some((memberDoc) =>
        shouldIncludeDocByWindow(state, memberDoc),
      );
    if (!includeByParentTimestamp && !includeByChildTimestamp) {
      continue;
    }
    migratedFolderCount += 1;
    const folderId = await mapFolderIdDeterministic(userId, folderDoc.id);
    const rawParent =
      (typeof folderData.parentId === "string" && folderData.parentId) ||
      (typeof folderData.parent_id === "string" && folderData.parent_id) ||
      "";
    const parentId = rawParent
      ? await mapFolderIdDeterministic(userId, rawParent)
      : null;
    const members: Array<{
      id: string;
      type: string;
      position: number;
    }> = [];
    for (const [index, memberDoc] of memberDocs.entries()) {
      const memberData = memberDoc.data;
      const memberType =
        typeof memberData.type === "string" ? memberData.type : "tag";
      const sourceMemberId =
        (typeof memberData.id === "string" && memberData.id) || memberDoc.id;
      let mappedMemberId = sourceMemberId;
      if (memberType === "tag") {
        mappedMemberId = await mapTagIdDeterministic(userId, sourceMemberId);
      }
      if (memberType === "folder") {
        mappedMemberId = await mapFolderIdDeterministic(userId, sourceMemberId);
      }
      members.push({
        id: mappedMemberId,
        type: memberType,
        position:
          typeof memberData.position === "number"
            ? memberData.position
            : Number.parseInt(String(memberData.position ?? index), 10),
      });
    }
    userFolderRows.push({
      id: folderId,
      user_id: userId,
      name:
        typeof folderData.name === "string" ? folderData.name : folderDoc.id,
      parent_id: parentId,
      members,
      created_at: toIso(folderData.createdAt, folderDoc.createTime),
      updated_at: toIso(folderData.updatedAt, folderDoc.updateTime),
    });
  }

  if (!state.dryRun && userFolderRows.length > 0) {
    const { error } = await deps.db
      .from("user_folders")
      .upsert(userFolderRows as TablesInsert<"user_folders">[]);
    if (error) throw error;
  }
  state.firestoreCounts.tagFolders += migratedFolderCount;
  state.migratedCounts.user_folders += userFolderRows.length;

  state.cursors = { ...state.cursors, folders: page.nextPageToken };
  if (!page.nextPageToken) {
    // Assets are migrated before content entities because some migrated
    // content/selector/thread references rely on image library IDs already
    // existing in user_content_entities.
    advancePhase(state, "assets");
  }
}
