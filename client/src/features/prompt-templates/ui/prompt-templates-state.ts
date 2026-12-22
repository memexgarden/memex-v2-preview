import { AI_CHAT_AUTO_MODEL_ID } from "@app/common/features/ai-chat/constants";
import type { AIChatSelectedModel } from "@app/common/features/ai-chat/types";
import {
  createPromptTemplateContentFromText,
  getPromptTemplateContent,
  getPromptTemplateTextFromContent,
} from "@app/common/features/prompt-templates/utils";
import type {
  AIThinkingLevel,
  PromptTemplate,
} from "@app/common/features/prompt-templates/storage/types";
import { getDefaultThinkingLevel } from "../utils/prompt-template-list-view";
import type {
  PromptTemplateDraft,
  PromptTemplatesLogicProps,
  PromptTemplatesState,
  SettingsPluginState,
} from "./prompt-templates-logic-types";

export const CLOSED_EDITOR = {
  editingId: null,
  editingAnchor: null,
  draft: null,
  isEmojiPickerOpen: false,
} satisfies Partial<PromptTemplatesState>;

export const NO_TEMPLATE_DRAG = {
  draggingTemplateId: null,
  dragTargetIndex: null,
  dragActiveOffset: 0,
  dragLayout: null,
} satisfies Partial<PromptTemplatesState>;

export function getInitialPromptTemplatesState(
  props: Pick<PromptTemplatesLogicProps, "showTemplateSearch">,
): PromptTemplatesState {
  return {
    templates: [],
    templatesLoadState: "pristine",
    templatesLoadError: null,
    templatesSyncState: "pristine",
    templatesSyncError: null,
    saveTemplatesState: "pristine",
    saveTemplatesError: null,
    saveEditingState: "pristine",
    saveEditingError: null,
    deleteTemplateState: "pristine",
    deleteTemplateError: null,
    ...CLOSED_EDITOR,
    addButtonElement: null,
    emojiButtonElement: null,
    isSearchOpen: false,
    isTagPickerOpen: false,
    orderedTemplateIds: [],
    templateSearchQuery: "",
    isTemplateSearchVisible: props.showTemplateSearch === true,
    ...NO_TEMPLATE_DRAG,
  };
}

/** The list accepts a write after its load, and one write at a time. */
export function isTemplateListWritable(
  state: Readonly<
    Pick<
      PromptTemplatesState,
      "templatesLoadState" | "saveTemplatesState" | "deleteTemplateState"
    >
  >,
): boolean {
  return (
    state.templatesLoadState === "success" &&
    state.saveTemplatesState !== "running" &&
    state.deleteTemplateState !== "running"
  );
}

export function buildTemplateDraft(
  template: PromptTemplate,
): PromptTemplateDraft {
  return {
    title: template.title,
    promptContent: getPromptTemplateContent(template),
    icon: template.icon,
    model: template.model,
    thinkingLevel: template.thinkingLevel ?? null,
  };
}

export function buildNewTemplateDraft(): PromptTemplateDraft {
  return {
    title: "New prompt",
    promptContent: createPromptTemplateContentFromText(""),
    icon: "🧠",
    model: null,
    thinkingLevel: null,
  };
}

/** The template fields that a save takes from the draft, without the level. */
export function getDraftTemplateFields(draft: PromptTemplateDraft) {
  return {
    title: draft.title,
    promptText: getPromptTemplateTextFromContent(draft.promptContent),
    promptContent: draft.promptContent,
    icon: draft.icon,
    model: draft.model,
  };
}

/** The "Chat model" row stores no model, as the old Auto option did. */
export function getDraftModel(
  value: string,
  model: AIChatSelectedModel | undefined,
): PromptTemplateDraft["model"] {
  return value === AI_CHAT_AUTO_MODEL_ID
    ? null
    : { id: value, name: model?.name?.trim() || value };
}

/** The default level is stored as no level, so it follows the setting. */
export function getDraftThinkingLevel(
  value: AIThinkingLevel,
  settingsState: Readonly<SettingsPluginState>,
): PromptTemplateDraft["thinkingLevel"] {
  return value === getDefaultThinkingLevel(settingsState) ? null : value;
}
