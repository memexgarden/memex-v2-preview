// Rows built from untyped Firestore documents are cast to the insert type of
// their table at each write; Postgres checks the columns.
import type {
  Json,
  TablesInsert,
} from "@app/common/features/core/database/database.types.ts";
import type { WrapperDeps } from "../_shared/wrapper.ts";
import { mapPromptTemplateIdDeterministic } from "./deterministic-ids.ts";
import type { FirestoreClientLike } from "./firestore-client.ts";
import { addWarningToState, advancePhase } from "./migration-state.ts";
import { shouldIncludeDocByWindow, toIso } from "./time-window.ts";
import type { MigrationState } from "./types.ts";

export async function stepPromptsPhase(
  deps: WrapperDeps,
  firestore: FirestoreClientLike,
  state: MigrationState,
  userId: string,
  pageSize: number,
): Promise<void> {
  const page = await firestore.listCollectionDocsPage(
    `users/${state.legacyFirebaseUid}/promptTemplates`,
    {
      pageSize,
      pageToken: state.cursors?.prompts ?? null,
    },
  );
  const docsToMigrate = page.docs.filter((templateDoc) =>
    shouldIncludeDocByWindow(state, templateDoc),
  );
  const rows = await Promise.all(
    docsToMigrate.map(async (templateDoc) => {
      const id = await mapPromptTemplateIdDeterministic(userId, templateDoc.id);
      return {
        id,
        user_id: userId,
        data: { ...templateDoc.data, id },
        created_at: toIso(templateDoc.data.createdAt, templateDoc.createTime),
        updated_at: toIso(templateDoc.data.updatedAt, templateDoc.updateTime),
      };
    }),
  );
  if (!state.dryRun && rows.length > 0) {
    const { error } = await deps.db
      .from("user_prompt_templates")
      .upsert(rows as TablesInsert<"user_prompt_templates">[]);
    if (error) throw error;
  }
  state.firestoreCounts.promptTemplates += docsToMigrate.length;
  state.migratedCounts.user_prompt_templates += rows.length;
  state.cursors = { ...state.cursors, prompts: page.nextPageToken };
  if (!page.nextPageToken) {
    advancePhase(state, "relations");
  }
}

export async function stepEntitlementsPhase(
  deps: WrapperDeps,
  firestore: FirestoreClientLike,
  state: MigrationState,
  userId: string,
): Promise<void> {
  const entitlementsDoc = await firestore.getDocument(
    `users/${state.legacyFirebaseUid}/entitlements/current`,
  );
  const shouldMigrateEntitlements =
    entitlementsDoc?.data && shouldIncludeDocByWindow(state, entitlementsDoc);
  if (shouldMigrateEntitlements && !state.dryRun) {
    const { error } = await deps.db
      .from("user_profiles")
      .update({
        entitlements: entitlementsDoc.data as Json,
        updated_at: new Date().toISOString(),
      })
      .eq("id", userId);
    if (error) {
      addWarningToState(state, {
        code: "ENTITLEMENTS_UPDATE_FAILED",
        message: error.message,
      });
    }
  }
  advancePhase(state, "recreateAnnotationText");
}
