import { AI_CHAT_AUTO_MODEL_ID } from "@app/common/features/ai-chat/types";
import {
  createProviderRuntimeModelSelectionValue,
  parseProviderRuntimeModelSelectionValue,
} from "@app/common/features/ai-runtime/types";
import type {
  AIThinkingLevel,
  PromptTemplate,
} from "@app/common/features/prompt-templates/storage/types";
import { getPromptTemplateTextFromContent } from "@app/common/features/core/utils/settings/prompt-template-content";
import {
  SETTINGS_CONFIG,
  type UserSettings,
} from "@app/common/features/users/types";
import type { JSONContent } from "@app/common/features/core/types/tiptap-json-content";

export interface PromptTemplateGroup {
  title: string;
  templates: PromptTemplate[];
}

/** The templates in the order that the list shows, also during a drag. */
export function orderTemplates(list: {
  templates: PromptTemplate[];
  orderedTemplateIds: string[];
}): PromptTemplate[] {
  const templatesById = new Map(
    list.templates.map((template) => [template.id, template]),
  );
  return list.orderedTemplateIds.flatMap((templateId) => {
    const template = templatesById.get(templateId);
    return template ? [template] : [];
  });
}

export function filterTemplates(
  templates: PromptTemplate[],
  query: string,
): PromptTemplate[] {
  const normalizedQuery = query.trim().toLowerCase();
  if (!normalizedQuery) {
    return templates;
  }
  return templates.filter((template) =>
    [template.title, template.category, template.promptText]
      .filter(Boolean)
      .join(" ")
      .toLowerCase()
      .includes(normalizedQuery),
  );
}

/** Favorites first, then one group for each category. */
export function groupTemplates(
  templates: PromptTemplate[],
): PromptTemplateGroup[] {
  const favoriteTemplates = templates.filter(
    (template) => template.isFavorite === true,
  );
  const groupedByCategory = new Map<string, PromptTemplate[]>();
  for (const template of templates) {
    if (template.isFavorite === true) {
      continue;
    }
    const category = template.category?.trim() || "General";
    groupedByCategory.set(category, [
      ...(groupedByCategory.get(category) ?? []),
      template,
    ]);
  }
  return [
    ...(favoriteTemplates.length > 0
      ? [{ title: "Favorites", templates: favoriteTemplates }]
      : []),
    ...[...groupedByCategory.entries()].map(([title, templates]) => ({
      title,
      templates,
    })),
  ];
}

/** The template in the editor: a stored one, or a new one from the draft. */
export function findEditingTemplate(editor: {
  editingId: string | null;
  templates: PromptTemplate[];
  draft: {
    title: string;
    promptContent: JSONContent;
    icon: string;
    model: PromptTemplate["model"];
    thinkingLevel: PromptTemplate["thinkingLevel"] | null;
  } | null;
}): PromptTemplate | null {
  const { editingId, templates, draft } = editor;
  if (!editingId) {
    return null;
  }
  const template = templates.find((t) => t.id === editingId);
  if (template) {
    return template;
  }
  if (!draft) {
    return null;
  }
  return {
    id: editingId,
    title: draft.title,
    promptText: getPromptTemplateTextFromContent(draft.promptContent),
    promptContent: draft.promptContent,
    icon: draft.icon,
    orderPos: 0,
    model: draft.model,
    ...(draft.thinkingLevel != null
      ? { thinkingLevel: draft.thinkingLevel }
      : {}),
  };
}

export function getDefaultThinkingLevel(settingsState: {
  settings?: UserSettings | null;
}): AIThinkingLevel {
  const storedAIChatConfig =
    settingsState.settings?.aiChat?.config ?? SETTINGS_CONFIG.aiChat.config;
  return {
    ...SETTINGS_CONFIG.aiChat.config.default_thinking_levels,
    ...storedAIChatConfig.default_thinking_levels,
  }.chat;
}

export function getModelSelectionValue(modelId: string | undefined): string {
  if (!modelId) return AI_CHAT_AUTO_MODEL_ID;
  return parseProviderRuntimeModelSelectionValue(modelId)
    ? modelId
    : createProviderRuntimeModelSelectionValue("openrouter", modelId);
}
