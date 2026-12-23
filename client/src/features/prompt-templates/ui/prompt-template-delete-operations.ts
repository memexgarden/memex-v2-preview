import type {
  PromptTemplate,
  PromptTemplateCollectionId,
} from "@app/common/features/prompt-templates/storage/types";
import { generateUUID } from "@app/common/features/core/utils/generate-uuid";
import type { ExtUIContextType } from "@/features/core/live/ui/types";
import {
  assignStoredTemplateIds,
  isDefaultTemplateId,
} from "../utils/prompt-template-list-changes";

/**
 * Deletes a template in the storage. A default template is not in the storage:
 * the other templates are stored without it. An empty list would bring the
 * defaults back, so the last one is stored and then deleted.
 *
 * Rule W: this is one delete of the user. It runs to the end after cleanup,
 * because a stop after the first write leaves the template in the storage.
 */
export async function deleteStoredTemplate(
  bgModules: {
    promptTemplates: Pick<
      ExtUIContextType["bgModules"]["promptTemplates"],
      "deletePromptTemplate" | "savePromptTemplate"
    >;
  },
  params: {
    target: PromptTemplate;
    /** The list without the target. */
    nextTemplates: PromptTemplate[];
    collectionId: PromptTemplateCollectionId;
    onListStored: (templates: PromptTemplate[]) => void;
    onTargetStored: (target: PromptTemplate) => void;
    /** Whether the local mirror of the last write is out of date. */
    onMirrorSync: (failed: boolean) => void;
  },
): Promise<void> {
  const { promptTemplates } = bgModules;
  const { target, collectionId, onMirrorSync } = params;
  if (isDefaultTemplateId(target.id)) {
    const templatesToSave = assignStoredTemplateIds(params.nextTemplates);
    if (templatesToSave.length > 0) {
      const result = await promptTemplates.savePromptTemplate(templatesToSave, {
        collectionId,
      });
      onMirrorSync(result === "sync-failed");
      params.onListStored(templatesToSave);
    } else {
      const persistedTarget = {
        ...target,
        id: generateUUID(),
      };
      const saveResult = await promptTemplates.savePromptTemplate(
        [persistedTarget],
        { collectionId },
      );
      onMirrorSync(saveResult === "sync-failed");
      params.onTargetStored(persistedTarget);
      const deleteResult = await promptTemplates.deletePromptTemplate(
        persistedTarget.id,
        { collectionId },
      );
      onMirrorSync(deleteResult === "sync-failed");
    }
  } else {
    const result = await promptTemplates.deletePromptTemplate(target.id, {
      collectionId,
    });
    onMirrorSync(result === "sync-failed");
  }
}
