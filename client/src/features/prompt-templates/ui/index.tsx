import { PromptTemplateRow } from "./prompt-template-row";
import { PromptTemplateEditorForm } from "./prompt-template-editor-form";
import { PromptTemplatePickerFooter } from "./prompt-template-picker-footer";
import { Alert, AlertDescription } from "@/features/core/ui/coss/alert";
import { useSyncExternalStore, type FC, type ReactNode } from "react";
import {
  subscribeToBrowserDeviceInfo,
  getBrowserDeviceInfoSnapshot,
  getDefaultBrowserDeviceInfo,
} from "@/features/ui-environment/device-info";
import { useOverlay } from "@/features/core/ui/components/overlay";
import { cn } from "@/features/core/ui/coss/lib/utils";
import { Toolbar } from "@/features/core/ui/coss/toolbar";
import { Input as TextField } from "@/features/core/ui/coss/input";
import { Button as ButtonComponent } from "@/features/core/ui/coss/button";
import type { EmojiClickData } from "@/features/emoji-picker/types";
import { lazySurface } from "@/features/global-ui-state/ui/full-screen-overlay/lazy-surface";
import { useLogic } from "@/features/core/logic/use-logic";
import { useLogicState } from "@app/common/features/core/logic/use-logic-state";
import { Spinner as LoadingIndicator } from "@/features/core/ui/coss/spinner";
import { Popover, PopoverPopup } from "@/features/core/ui/coss/popover";
import { PromptTemplatesLogic } from "./prompt-templates-logic";
import type { PromptTemplateDefaults } from "./prompt-templates-logic-types";
import type {
  PromptTemplate,
  PromptTemplateCollectionId,
} from "@app/common/features/prompt-templates/storage/types";
import { useUIContext } from "@/ui-scripts/context-provider";
import { MobileBottomSheetPortal } from "@/features/mobile-bottom-sheet";
import type { AIChatModelPickerSource } from "@/features/agent-chat/ui/model-controls";
import { Tree } from "@/features/core/ui/project-registry/tree/tree";
import { PlusIcon } from "@/features/icons";

interface PromptTemplatesProps {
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
// The emoji picker loads when a template's icon is first changed.
const EmojiPicker = lazySurface(() =>
  import("@/features/emoji-picker/ui").then((module) => module.default),
);
export const PromptTemplates: FC<PromptTemplatesProps> = ({
  onTemplateSelect,
  onDefaultTemplateChange,
  collectionId,
  selectedTemplateId,
  defaultTemplates,
  hideTemplateActions = false,
  heading = "Prompt templates",
  hideHeader = false,
  pickerMode = false,
  showTemplateSearch = false,
  showPickerFooter = false,
  pickerFooterAction,
  showPickerToolbar = false,
  pickerToolbarLeading,
  pickerToolbarTitle,
  pickerToolbarAction,
  pickerToolbarBelow,
  onPickerClose,
  modelPicker,
}) => {
  const tooltipDeviceInfo = useSyncExternalStore(
    subscribeToBrowserDeviceInfo,
    getBrowserDeviceInfoSnapshot,
    getDefaultBrowserDeviceInfo,
  );

  const context = useUIContext();
  const globalState = useLogicState(context.globalLogic);
  const isMobile = globalState.isMobile;
  const logicInputs1 = {
    events: context.events,
    uiCapabilities: context.uiCapabilities,
    shadowRoot: context.shadowRoot,
    promptTemplateCollectionId: collectionId,
    promptTemplateDefaults: defaultTemplates,
    showTemplateSearch,
    showPickerFooter,
    onDefaultTemplateChange,
  };
  const { logic, state } = useLogic({
    LogicClass: PromptTemplatesLogic,
    deps: {
      services: context.services,
      globalLogic: context.globalLogic,
      bgModules: context.bgModules,
      storage: context.storage,
    },
    inputs: logicInputs1,
  });
  const settingsPluginState = useLogicState(
    context.globalLogic.plugins.settings,
  );
  const settings = settingsPluginState.settings;
  const settingsState = { settings };
  const templates = state.templates;
  const templatesLoadState = state.templatesLoadState;
  const templateWritesDisabled =
    templatesLoadState !== "success" ||
    state.saveTemplatesState === "running" ||
    state.deleteTemplateState === "running";
  const editingTemplate = logic.getEditingTemplate(state);
  const draft = state.draft;
  const {
    isSearchOpen,
    isTagPickerOpen,
    templateSearchQuery,
    isTemplateSearchVisible,
    draggingTemplateId,
  } = state;
  const {
    setAddButtonElement,
    listRef,
    templateEditorRef,
    pickerFooterSearchRef,
    pickerFooterSearchInputRef,
    setEmojiButtonElement,
  } = logic;
  const { addButtonElement, emojiButtonElement } = state;
  const editorOverlay = useOverlay({
    kind: "popover",
    isOpen: editingTemplate != null && draft != null && !isMobile,
    targetRef: state.editingAnchor ?? addButtonElement,
    placement: "bottom-start",
    onClose: () => logic.closeEditor(),
    overlayId: "prompt-template-editor",
  });
  const emojiOverlay = useOverlay({
    kind: "popover",
    isOpen: state.isEmojiPickerOpen,
    targetRef: emojiButtonElement,
    placement: "bottom-start",
    onClose: () => logic.closeEmojiPicker(),
    overlayId: "prompt-template-emoji-picker",
  });
  const promptTemplateDefaultThinkingLevel =
    logic.getPromptTemplateDefaultThinkingLevel(settingsState);
  const editorId = logic.getEditorId(state);
  const draftModelValue = logic.getDraftModelSelectionValue(state);
  const hasPickerControls = showPickerFooter || showPickerToolbar;
  const mobileEditorPortalContainer =
    typeof document === "undefined" ? null : document.body;
  const shouldAnimateTemplateList =
    templatesLoadState === "success" && templates.length > 0;
  const orderedTemplates = logic.getOrderedTemplates(state);
  const filteredTemplates = logic.getFilteredTemplates(state);
  const groupedTemplates = logic.getGroupedTemplates(
    pickerMode,
    filteredTemplates,
  );
  const defaultTemplate = logic.getDefaultTemplate(state);
  const pickerToolbarBelowContent =
    typeof pickerToolbarBelow === "function"
      ? pickerToolbarBelow({
          createTemplate: (partial) => logic.createTemplate(partial),
        })
      : pickerToolbarBelow;

  const templateEditorContent =
    editingTemplate && draft ? (
      <PromptTemplateEditorForm
        logic={logic}
        state={state}
        draft={draft}
        editorId={editorId}
        draftModelValue={draftModelValue}
        promptTemplateDefaultThinkingLevel={promptTemplateDefaultThinkingLevel}
        modelPicker={modelPicker}
        isSearchOpen={isSearchOpen}
        isTagPickerOpen={isTagPickerOpen}
        templateWritesDisabled={templateWritesDisabled}
      />
    ) : null;

  return (
    <div
      className={cn(
        "relative w-full",
        (({ partHasPickerFooter }) =>
          partHasPickerFooter
            ? cn("flex", "flex-auto", "flex-col", "min-h-0")
            : "")({ partHasPickerFooter: hasPickerControls }),
        undefined,
      )}
    >
      {showPickerToolbar ? (
        <Toolbar className="z-2 grid grid-cols-3 flex-none items-center mb-4">
          <div className="flex min-w-0 items-center justify-self-start gap-2">
            {pickerToolbarLeading}
          </div>
          <span className={cn("min-w-0 justify-self-center", undefined)}>
            {pickerToolbarTitle}
          </span>
          <div
            className={cn(
              "flex flex-none items-center justify-end justify-self-end gap-2",
              undefined,
            )}
          >
            {pickerToolbarAction}
            <div
              ref={setAddButtonElement}
              className={cn("flex-none", undefined)}
            >
              <ButtonComponent
                size="sm"
                disabled={templateWritesDisabled}
                aria-label="Add template"
                onClick={() => logic.addTemplateAndOpenEditor(addButtonElement)}
                variant={"outline"}
              >
                <PlusIcon className="shrink-0" />
                {isMobile ? undefined : "Template"}
              </ButtonComponent>
            </div>
          </div>
        </Toolbar>
      ) : null}
      {!hideHeader ? (
        <div
          className={cn(
            "flex items-center justify-between mb-3 px-2",
            undefined,
          )}
        >
          <span className={cn("text-muted-foreground", undefined)}>
            {heading}
          </span>
          {!hideTemplateActions && (
            <div ref={setAddButtonElement} className={cn(undefined)}>
              <ButtonComponent
                disabled={templateWritesDisabled}
                aria-label="Add template"
                onClick={() => logic.addTemplateAndOpenEditor(addButtonElement)}
                variant={"ghost"}
                size="icon-sm"
              >
                <PlusIcon className="shrink-0" />
              </ButtonComponent>
            </div>
          )}
        </div>
      ) : null}
      {isTemplateSearchVisible && !showPickerFooter ? (
        <div className={cn("mb-3", undefined)}>
          <TextField
            size="sm"
            value={templateSearchQuery}
            placeholder="Search templates"
            onChange={(event) =>
              logic.setTemplateSearchQuery(event.target.value)
            }
          />
        </div>
      ) : null}
      {hideHeader && !hideTemplateActions && !showPickerToolbar ? (
        <div
          ref={setAddButtonElement}
          className={cn(
            "absolute w-0.25 h-0.25 overflow-hidden whitespace-nowrap",
            undefined,
          )}
        >
          <ButtonComponent
            disabled={templateWritesDisabled}
            onClick={() => logic.addTemplateAndOpenEditor(addButtonElement)}
            variant={"ghost"}
            size="icon-sm"
          >
            <PlusIcon className="shrink-0" />
          </ButtonComponent>
        </div>
      ) : null}
      <Tree
        ref={listRef}
        key={templatesLoadState}
        aria-label={heading}
        className={cn(hasPickerControls && "flex-auto min-h-0 overflow-y-auto")}
      >
        {showPickerToolbar && pickerToolbarBelowContent != null ? (
          <div className="w-full">{pickerToolbarBelowContent}</div>
        ) : null}
        {templatesLoadState === "pristine" ||
        templatesLoadState === "running" ? (
          <div className={cn("flex justify-center py-8 px-0", undefined)}>
            <LoadingIndicator />
          </div>
        ) : templatesLoadState === "error" ? (
          <Alert variant="error">
            <AlertDescription>Could not load prompt templates</AlertDescription>
          </Alert>
        ) : templates.length === 0 ? (
          <div className="px-2 py-1.5 text-muted-foreground text-sm">
            No prompts defined yet.
          </div>
        ) : filteredTemplates.length === 0 ? (
          <div className="px-2 py-1.5 text-muted-foreground text-sm">
            No templates found.
          </div>
        ) : (
          groupedTemplates.flatMap((group) => [
            group.title ? (
              <div
                key={`group-${group.title}`}
                className="px-2 pt-3 pb-1 text-muted-foreground text-sm"
              >
                {group.title}
              </div>
            ) : null,
            ...group.templates.map((template) => {
              const index = orderedTemplates.findIndex(
                (item) => item.id === template.id,
              );

              return (
                <PromptTemplateRow
                  key={template.id}
                  template={template}
                  isDefault={
                    defaultTemplate != null
                      ? template.id === defaultTemplate.id
                      : index === 0
                  }
                  isSelected={template.id === selectedTemplateId}
                  hideActions={hideTemplateActions}
                  alwaysShowActions={isMobile || pickerMode}
                  canEdit={!(pickerMode && template.isReadonly === true)}
                  canReorder={!pickerMode || template.isFavorite === true}
                  showFavoriteAction={pickerMode}
                  writesDisabled={templateWritesDisabled}
                  dragOffset={logic.getTemplateRowOffset(template.id, state)}
                  isDragging={draggingTemplateId === template.id}
                  onSelect={onTemplateSelect}
                  onEdit={(event) => {
                    logic.openEditor(
                      template,
                      event.currentTarget as HTMLElement,
                    );
                  }}
                  onDelete={() => {
                    void logic.deleteTemplate(template.id);
                  }}
                  onFavoriteToggle={() => {
                    void logic.toggleTemplateFavorite(template.id);
                  }}
                  onDragStart={(event) =>
                    logic.handleTemplateDragStart({
                      templateId: template.id,
                      event,
                      visibleTemplates: group.templates,
                    })
                  }
                />
              );
            }),
          ])
        )}
      </Tree>
      {templateEditorContent && isMobile && mobileEditorPortalContainer && (
        <MobileBottomSheetPortal
          portalContainer={mobileEditorPortalContainer}
          title="Edit prompt"
          ariaLabel="Edit prompt template"
          panelHeight="90vh"
          contentVariant="content"
          bodyPadding="default"
          panelTestId="prompt-template-editor-mobile-sheet"
          onClose={() => logic.closeEditor()}
        >
          {templateEditorContent}
        </MobileBottomSheetPortal>
      )}
      {templateEditorContent && !isMobile && (
        <Popover {...editorOverlay.rootProps} modal={false}>
          <PopoverPopup
            anchor={state.editingAnchor ?? addButtonElement}
            {...editorOverlay.positionProps}
            portalProps={editorOverlay.portalProps}
            {...editorOverlay.popupProps}
            {...editorOverlay.focusProps}
            className="w-130"
          >
            {templateEditorContent}
          </PopoverPopup>
        </Popover>
      )}
      {state.isEmojiPickerOpen && emojiButtonElement && (
        <Popover {...emojiOverlay.rootProps} modal={false}>
          <PopoverPopup
            anchor={emojiButtonElement}
            {...emojiOverlay.positionProps}
            portalProps={emojiOverlay.portalProps}
            {...emojiOverlay.popupProps}
            {...emojiOverlay.focusProps}
            onClick={(e) => {
              e.stopPropagation();
            }}
            className="w-88"
          >
            <div className="p-2 bg-card">
              <EmojiPicker
                onEmojiClick={(emojiData: EmojiClickData) => {
                  logic.updateDraft({
                    icon: emojiData.emoji,
                  });
                  logic.closeEmojiPicker();
                }}
              />
            </div>
          </PopoverPopup>
        </Popover>
      )}
      {showPickerFooter ? (
        <PromptTemplatePickerFooter
          logic={logic}
          templateWritesDisabled={templateWritesDisabled}
          addButtonElement={addButtonElement}
          isTemplateSearchVisible={isTemplateSearchVisible}
          templateSearchQuery={templateSearchQuery}
          shouldUseHoverInteractions={
            tooltipDeviceInfo.shouldUseHoverInteractions
          }
          pickerFooterAction={pickerFooterAction}
          onPickerClose={onPickerClose}
        />
      ) : null}
    </div>
  );
};
