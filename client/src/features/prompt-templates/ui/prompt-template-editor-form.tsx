import { Field, FieldLabel } from "@/features/core/ui/coss/field";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/features/core/ui/coss/input-group";
import { Label } from "@/features/core/ui/coss/label";
import { Button as ButtonComponent } from "@/features/core/ui/coss/button";
import type { AIThinkingLevel } from "@app/common/features/prompt-templates/storage/types";
import type { AIChatModelPickerSource } from "@/features/agent-chat/ui/model-controls";
import { PromptTemplateComposer } from "./prompt-template-composer";
import type { PromptTemplatesLogic } from "./prompt-templates-logic";
import type {
  PromptTemplateDraft,
  PromptTemplatesState,
} from "./prompt-templates-logic-types";

export function PromptTemplateEditorForm({
  logic,
  state,
  draft,
  editorId,
  draftModelValue,
  promptTemplateDefaultThinkingLevel,
  modelPicker,
  isSearchOpen,
  isTagPickerOpen,
  templateWritesDisabled,
}: {
  logic: PromptTemplatesLogic;
  state: PromptTemplatesState;
  draft: PromptTemplateDraft;
  editorId: string;
  draftModelValue: string;
  promptTemplateDefaultThinkingLevel: AIThinkingLevel;
  modelPicker: AIChatModelPickerSource | undefined;
  isSearchOpen: boolean;
  isTagPickerOpen: boolean;
  templateWritesDisabled: boolean;
}) {
  const { setEmojiButtonElement, templateEditorRef } = logic;

  return (
    <div className="flex w-full min-w-0 flex-col gap-4">
      <Field>
        <FieldLabel>Title</FieldLabel>
        <InputGroup>
          <InputGroupAddon>
            <ButtonComponent
              ref={setEmojiButtonElement}
              onClick={() => logic.openEmojiPicker()}
              variant="ghost"
              size="icon-xs"
              aria-label="Choose icon"
            >
              {draft.icon || "😀"}
            </ButtonComponent>
          </InputGroupAddon>
          <InputGroupInput
            value={draft.title}
            placeholder="Template title"
            onChange={(event) =>
              logic.updateDraft({ title: event.target.value })
            }
          />
        </InputGroup>
      </Field>
      <div className="flex w-full flex-col gap-2">
        <Label render={<span />}>Prompt</Label>
        <PromptTemplateComposer
          ref={templateEditorRef}
          editorId={editorId}
          selectedModelValue={draftModelValue}
          selectedModelName={draft.model?.name}
          onSelectedModelChange={logic.updateDraftModel}
          selectedThinkingLevel={
            draft.thinkingLevel ?? promptTemplateDefaultThinkingLevel
          }
          onSelectedThinkingLevelChange={logic.updateDraftThinkingLevel}
          modelPicker={modelPicker}
          onConfirm={() => undefined}
          onCancel={() => undefined}
          placeholder="Write a reusable prompt..."
          editable
          focusWhenReady
          content={draft.promptContent}
          onContentChanged={(content) =>
            logic.updateDraft({
              promptContent: content,
            })
          }
          onDraftContentChanged={(content) =>
            logic.updateDraft({
              promptContent: content,
            })
          }
          editMode="edit"
          isSearchOpen={isSearchOpen}
          onSearchToggle={logic.setSearchOpen}
          onSearchSelect={(entity) => logic.addMention(entity.id)}
          isTagPickerOpen={isTagPickerOpen}
          onTagPickerToggle={logic.setTagPickerOpen}
          onTagSelect={(tag) => logic.addMention(tag.id, tag.id)}
          hideFooterActions
          showModelSelectorWhenFooterHidden
        />
      </div>
      <div className="flex items-center justify-end gap-2">
        {logic.isEditingExistingTemplate(state) ? (
          <ButtonComponent
            size="sm"
            variant="destructive-outline"
            className="mr-auto"
            disabled={templateWritesDisabled}
            loading={state.deleteTemplateState === "running"}
            onClick={() => void logic.deleteEditingTemplate()}
          >
            {"Delete"}
          </ButtonComponent>
        ) : null}
        <ButtonComponent
          size="sm"
          onClick={() => logic.closeEditor()}
          variant={"secondary"}
        >
          {"Cancel"}
        </ButtonComponent>
        <ButtonComponent
          size="sm"
          disabled={templateWritesDisabled}
          loading={state.saveEditingState === "running"}
          onClick={() => logic.saveEditingTemplate()}
          variant={"default"}
        >
          {"Save"}
        </ButtonComponent>
      </div>
    </div>
  );
}
