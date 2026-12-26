import type { TaskState } from "@app/common/features/core/logic/logic";
import type { Content, Editor, JSONContent } from "@tiptap/react";
import type { ExtUIContextType } from "@/features/core/live/ui/types";
import type {
  EditorCommandRequest,
  EditorConfirmEditOptions,
} from "@/features/dashboard/types";
import type { MemexReferenceActivation } from "./ui/contexts";
import type { MemexContentEntityResolver } from "@/features/core/utils/content-entity-resolver";
import type { EditorCommandActions } from "./utils/editor-command-runner";
import type { MemexReferenceStorageAttrs } from "./utils/reference-storage";

export type MemexEditorDependencies = Pick<
  ExtUIContextType,
  "services" | "globalLogic" | "bgModules" | "storage"
>;

/** The runtime fields other than `events` are read live from the deps. */
export interface MemexEditorLogicProps extends Pick<
  ExtUIContextType,
  "events"
> {
  commandActions: EditorCommandActions;
  onConfirm: (options?: EditorConfirmEditOptions) => void;
  onCancel: () => void;
  content?: Content;
  editorId: string;
  type?: "user" | "assistant";
  editable?: boolean;
  onFocus?: () => void;
  onEditorReady?: (editor: Editor) => void;
  contentEntityResolver?: MemexContentEntityResolver;
  onContentChanged?: (content: JSONContent) => void;
  onKeyDown?: (event: KeyboardEvent) => void;
  /** Focuses the document once the editor is ready. */
  focusWhenReady?: boolean;
  /** `focusWhenReady` only while nothing else on the page has focus. */
  keepOtherFocus?: boolean;
  /**
   * `focusWhenReady` only while the person has no text selected on the page and
   * writes in no other field, for an editor that can appear after they moved on.
   */
  keepTextInUse?: boolean;
  placeholder?: string;
  showPlaceholderWhenReadOnly?: boolean;
  className?: string;
  context?: "notes" | "agent-chat";
  currentContentEntityId?: string;
  editorState?: "default" | "search";
  isStreaming?: boolean;
  highlightQuery?: string;
  referenceResolutionState?: "loading" | "settled";
  assetUserId?: string;
  onReferenceSearchStateChange?: (
    request: ExternalReferenceSearchRequest | null,
  ) => void;
  onInitialDisplayReady?: () => void;
}

export type AddMentionOptions = {
  replaceEmptyEditor?: boolean;
  appendIfNotEditable?: boolean;
};

/** Where an open suggestion popup shows, and what the user typed for it. */
export type EditorPopupState = {
  isActive: boolean;
  query: string;
  position: { x: number; y: number };
} | null;

/** The state of the editor Logic that the component reads. */
export interface MemexEditorState {
  bootstrapEditorState: TaskState;
  bootstrapEditorError: string | null;
  isEditorReady: boolean;
  pendingEdits: boolean;
  initialContent?: Content;
  mentionState: EditorPopupState;
  tagPickerState: EditorPopupState;
  isInitialCommandBootstrapComplete: boolean;
  isInitialDocumentPaintReady: boolean;
}

export interface MemexEditorProps extends Omit<
  MemexEditorLogicProps,
  keyof ExtUIContextType | "commandActions"
> {
  externalReferenceCounters?: Record<string, number>;
  onReferenceActivate?: (params: MemexReferenceActivation) => boolean | void;
}

export interface MemexEditorRef {
  isReady: () => boolean;
  waitUntilReady: (timeoutMs?: number) => Promise<void>;
  focus: (force?: boolean) => void;
  focusWithoutHostScroll: (force?: boolean) => void;
  focusEndWithoutHostScroll: (force?: boolean) => void;
  getEditorJSONState: () => JSONContent;
  getEditorHtmlState: () => string;
  getSelectedText: () => string;
  insertVoiceProcessingPlaceholder: (params: {
    id: string;
    label: string;
  }) => boolean;
  replaceVoiceProcessingPlaceholder: (id: string, content: Content) => boolean;
  removeVoiceProcessingPlaceholder: (id: string) => boolean;
  setContent: (content: Content) => void;
  insertStructuredContentAtCursor: (
    content: Content,
    options?: {
      startOnNewLine?: boolean;
    },
  ) => void;
  appendStructuredContent: (content: Content) => void;
  appendText: (text: string) => void;
  addMention: (
    mention: MemexReferenceStorageAttrs,
    options?: AddMentionOptions,
  ) => void | Promise<void>;
  appendContent: (content: string) => void; // html string - appends to end
  getEditorId: () => string;
  clearContent: () => void;
  confirmEdit: (options?: EditorConfirmEditOptions) => void;
  executeEditorCommand: (request: EditorCommandRequest) => Promise<boolean>;
  cancelEdit: () => void;
  onBlur: () => void;
  isEmpty: () => boolean;
  isFocused: () => boolean;
  isEditable: () => boolean;
  setAnimationEnabled: (enabled: boolean) => void;
  resetSegmentIndex: () => void;
}

export interface ExternalReferenceSearchRequest {
  editorId: string;
  onClose: () => void;
}

export type {
  MemexEditorContext,
  MemexReferenceEmbedModeContext,
} from "./ui/contexts";
export type { MemexStaticContentProps } from "./ui/static-content";
export type BuildReferenceRuntime =
  typeof import("./utils/reference-utils").buildReferenceRuntime;
