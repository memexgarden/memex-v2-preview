import type { PromptTemplate } from "@app/common/features/prompt-templates/storage/types";
import { createPromptTemplateContentFromText } from "@app/common/features/core/utils/settings/prompt-template-content";
import { DEFAULT_PROMPT_TEMPLATE_FALLBACK_TEXT } from "../types";

export const DEFAULT_PROMPTS: Array<Omit<PromptTemplate, "id" | "orderPos">> = [
  {
    title: "Summarize page",
    promptText: DEFAULT_PROMPT_TEMPLATE_FALLBACK_TEXT,
    promptContent: createPromptTemplateContentFromText(
      DEFAULT_PROMPT_TEMPLATE_FALLBACK_TEXT,
    ),
    icon: "📝",
    model: null,
  },
  {
    title: "Brainstorm follow-ups",
    promptText:
      "Suggest three follow-up questions or actions based on the current content.",
    promptContent: createPromptTemplateContentFromText(
      "Suggest three follow-up questions or actions based on the current content.",
    ),
    icon: "💡",
    model: null,
  },
  {
    title: "Extract facts",
    promptText:
      "List the most important facts or figures mentioned here, including citations when possible.",
    promptContent: createPromptTemplateContentFromText(
      "List the most important facts or figures mentioned here, including citations when possible.",
    ),
    icon: "📌",
    model: null,
  },
];
