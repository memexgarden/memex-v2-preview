import type { TaskState } from "@app/common/features/core/logic/logic";
import type {
  PromptTemplate,
  PromptTemplateCollectionId,
} from "@app/common/features/prompt-templates/storage/types";
import type { JSONContent } from "@app/common/features/core/types/tiptap-json-content";
import type { ExtUIContextType } from "@/features/core/live/ui/types";

export type PromptTemplateDefaults = Array<
  Omit<PromptTemplate, "id" | "orderPos">
>;

export interface PromptTemplateDraft {
  title: string;
  promptContent: JSONContent;
  icon: string;
  model: PromptTemplate["model"];
  thinkingLevel: PromptTemplate["thinkingLevel"] | null;
}

export interface PromptTemplatesState {
  templates: PromptTemplate[];
  templatesLoadState: TaskState;
  templatesLoadError: string | null;
  templatesSyncState: TaskState;
  templatesSyncError: string | null;
  saveTemplatesState: TaskState;
  saveTemplatesError: string | null;
  saveEditingState: TaskState;
  saveEditingError: string | null;
  deleteTemplateState: TaskState;
  deleteTemplateError: string | null;
  editingId: string | null;
  editingAnchor: HTMLElement | null;
  addButtonElement: HTMLDivElement | null;
  emojiButtonElement: HTMLButtonElement | null;
  draft: PromptTemplateDraft | null;
  isEmojiPickerOpen: boolean;
  isSearchOpen: boolean;
  isTagPickerOpen: boolean;
  orderedTemplateIds: string[];
  templateSearchQuery: string;
  isTemplateSearchVisible: boolean;
  draggingTemplateId: string | null;
  dragTargetIndex: number | null;
  dragActiveOffset: number;
  dragLayout: {
    ids: string[];
    originalIndex: number;
    rowDisplacement: number;
  } | null;
}

interface PromptTemplateDragRow {
  id: string;
  centerY: number;
  height: number;
}

export interface PromptTemplateDragSession {
  templateId: string;
  startY: number;
  originalIndex: number;
  targetIndex: number;
  rows: PromptTemplateDragRow[];
}

interface Dependencies extends ExtUIContextType {
  promptTemplateCollectionId?: PromptTemplateCollectionId;
  promptTemplateDefaults?: PromptTemplateDefaults;
  showTemplateSearch?: boolean;
  showPickerFooter?: boolean;
  onDefaultTemplateChange?: (template: PromptTemplate | null) => void;
}

type PromptTemplatesLogicIdentityDependencies = Pick<
  Dependencies,
  "services" | "globalLogic" | "bgModules" | "storage"
>;
export type PromptTemplatesLogicProps = Omit<
  Dependencies,
  keyof PromptTemplatesLogicIdentityDependencies | "globalState"
>;

export type PromptTemplatesLogicDeps =
  PromptTemplatesLogicIdentityDependencies & {
    initialInputs: PromptTemplatesLogicProps;
  };

/** Only `settings` is read, so render can pass a narrowly subscribed value. */
export type SettingsPluginState = Pick<
  PromptTemplatesLogicIdentityDependencies["globalLogic"]["plugins"]["settings"]["state"],
  "settings"
>;
