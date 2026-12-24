import { Effect } from "effect";
import type { PromptTemplate } from "@app/common/features/prompt-templates/storage/types";
import type { PromptTemplateDraft } from "./prompt-templates-logic-types";
import { getDraftTemplateFields } from "./prompt-templates-state";

interface TemplateEditor {
  readonly state: { readonly templates: PromptTemplate[] };
  createTemplate: (partial: Partial<PromptTemplate>) => Promise<PromptTemplate>;
  updateTemplate: (updated: PromptTemplate) => Promise<boolean>;
}

const toError = (error: unknown) => error;

/** Creates the template of a new draft, or stores the edited one. */
export function saveDraftEffect(
  editor: TemplateEditor,
  { templateId, draft }: { templateId: string; draft: PromptTemplateDraft },
): Effect.Effect<void, unknown> {
  return Effect.gen(function* () {
    const template = editor.state.templates.find(({ id }) => id === templateId);
    const changes = yield* Effect.try({
      try: () => getDraftTemplateFields(draft),
      catch: toError,
    });
    if (!template) {
      yield* Effect.tryPromise({
        try: () =>
          editor.createTemplate({
            ...changes,
            thinkingLevel: draft.thinkingLevel,
          }),
        catch: toError,
      });
      return;
    }
    const saved = yield* Effect.tryPromise({
      try: () =>
        editor.updateTemplate({
          ...template,
          ...changes,
          thinkingLevel: draft.thinkingLevel ?? undefined,
        }),
      catch: toError,
    });
    if (!saved) yield* Effect.fail(new Error("Could not save prompt template"));
  });
}
