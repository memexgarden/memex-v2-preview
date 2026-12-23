import { Effect } from "effect";
import type {
  PromptTemplate,
  PromptTemplateCollectionId,
} from "@app/common/features/prompt-templates/storage/types";
import { generateUUID } from "@app/common/features/core/utils/generate-uuid";
import type { ExtUIContextType } from "@/features/core/live/ui/types";
import type { PromptTemplateWriteResult } from "../logic/types";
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
export function deleteStoredTemplate(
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
): Effect.Effect<void, unknown> {
  const { promptTemplates } = bgModules;
  const { target, collectionId, onMirrorSync } = params;
  const save = (templates: PromptTemplate[]) =>
    Effect.tryPromise({
      try: () =>
        promptTemplates.savePromptTemplate(templates, { collectionId }),
      catch: (error) => error,
    }).pipe(Effect.tap(noteMirrorSync));
  const remove = (templateId: string) =>
    Effect.tryPromise({
      try: () =>
        promptTemplates.deletePromptTemplate(templateId, { collectionId }),
      catch: (error) => error,
    }).pipe(Effect.tap(noteMirrorSync));
  const noteMirrorSync = (result: PromptTemplateWriteResult) =>
    Effect.sync(() => onMirrorSync(result === "sync-failed"));

  return Effect.uninterruptible(
    Effect.gen(function* () {
      if (!isDefaultTemplateId(target.id)) {
        yield* remove(target.id);
        return;
      }
      const templatesToSave = assignStoredTemplateIds(params.nextTemplates);
      if (templatesToSave.length > 0) {
        yield* save(templatesToSave);
        params.onListStored(templatesToSave);
        return;
      }
      const persistedTarget = { ...target, id: generateUUID() };
      yield* save([persistedTarget]);
      params.onTargetStored(persistedTarget);
      yield* remove(persistedTarget.id);
    }),
  );
}
