import type { WrapperDeps } from "../_shared/wrapper.ts";
import {
  createFirestoreClient,
  createStorageClient,
} from "./migration-request.ts";
import { stepRecreateAnnotationTextPhase } from "./step-annotation-text.ts";
import { stepAssetsPhase } from "./step-assets.ts";
import { stepContentPhase } from "./step-content.ts";
import { stepIndexingPhase } from "./step-indexing.ts";
import { stepProfilePhase } from "./step-profile.ts";
import {
  stepEntitlementsPhase,
  stepPromptsPhase,
} from "./step-prompts-entitlements.ts";
import { stepRelationsPhase } from "./step-relations.ts";
import { stepFoldersPhase, stepTagsPhase } from "./step-tags-folders.ts";
import { stepThreadsPhase } from "./step-threads.ts";
import type { MigrationSourceOverride, MigrationState } from "./types.ts";

export async function processMigrationStep(
  deps: WrapperDeps,
  state: MigrationState,
  pageSize: number,
  sourceOverride?: MigrationSourceOverride,
): Promise<MigrationState> {
  if (state.status !== "running" || state.phase === "complete") {
    return state;
  }
  const firestore = createFirestoreClient(
    state.legacyFirebaseUid,
    sourceOverride,
  );
  const userId = deps.userId as string;
  switch (state.phase) {
    case "profile":
      await stepProfilePhase(deps, firestore, state, userId);
      break;
    case "tags":
      await stepTagsPhase(deps, firestore, state, userId, pageSize);
      break;
    case "folders":
      await stepFoldersPhase(deps, firestore, state, userId, pageSize);
      break;
    case "assets": {
      const storage = createStorageClient(
        state.legacyFirebaseUid,
        sourceOverride,
      );
      await stepAssetsPhase(deps, storage, state, userId, pageSize);
      break;
    }
    case "content":
      await stepContentPhase(deps, firestore, state, userId, pageSize);
      break;
    case "threads":
      await stepThreadsPhase(deps, firestore, state, userId, pageSize);
      break;
    case "prompts":
      await stepPromptsPhase(deps, firestore, state, userId, pageSize);
      break;
    case "relations":
      await stepRelationsPhase(deps, firestore, state, userId, pageSize);
      break;
    case "entitlements":
      await stepEntitlementsPhase(deps, firestore, state, userId);
      break;
    case "recreateAnnotationText":
      await stepRecreateAnnotationTextPhase(deps, state, userId, pageSize);
      break;
    case "indexing":
      await stepIndexingPhase(deps, state, userId, pageSize);
      break;
  }
  state.updatedAt = new Date().toISOString();
  return state;
}
