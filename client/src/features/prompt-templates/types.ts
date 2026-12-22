import type { ReactNode } from "@/features/core/logic/react-types";
import type {
  PromptTemplate,
  PromptTemplateCollectionId,
} from "@app/common/features/prompt-templates/storage/types";
import type { AIChatModelPickerSource } from "@/features/agent-chat/types";
import type { PromptTemplateDefaults } from "./ui/prompt-templates-logic-types";

/** The text of the first default prompt, for a question without its own text. */
export const DEFAULT_PROMPT_TEMPLATE_FALLBACK_TEXT =
  "Summarize the key ideas of this page in a clear and concise bullet list.";

export interface PromptTemplatesProps {
  onTemplateSelect?: (template: PromptTemplate) => void;
  onDefaultTemplateChange?: (template: PromptTemplate | null) => void;
  collectionId?: PromptTemplateCollectionId;
  selectedTemplateId?: string | null;
  defaultTemplates?: PromptTemplateDefaults;
  hideTemplateActions?: boolean;
  heading?: string;
  hideHeader?: boolean;
  pickerMode?: boolean;
  showTemplateSearch?: boolean;
  showPickerFooter?: boolean;
  pickerFooterAction?: ReactNode;
  showPickerToolbar?: boolean;
  pickerToolbarLeading?: ReactNode;
  pickerToolbarTitle?: ReactNode;
  pickerToolbarAction?: ReactNode;
  pickerToolbarBelow?:
    | ReactNode
    | ((actions: {
        createTemplate: (
          partial?: Partial<PromptTemplate>,
        ) => Promise<PromptTemplate>;
      }) => ReactNode);
  onPickerClose?: () => void;
  /** The chat's model list and favourites, which templates pick from. */
  modelPicker?: AIChatModelPickerSource;
}
