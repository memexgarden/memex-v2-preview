import { Suspense, forwardRef, useSyncExternalStore } from "react";
import {
  subscribeToBrowserDeviceInfo,
  getBrowserDeviceInfoSnapshot,
  getDefaultBrowserDeviceInfo,
} from "@/features/ui-environment/device-info";
import { cn } from "@/features/core/ui/coss/lib/utils";
import { Button as ButtonComponent } from "@/features/core/ui/coss/button";
import { lazySurface } from "@/features/global-ui-state/ui/full-screen-overlay/lazy-surface";
import { useLogic } from "@/features/core/logic/use-logic";
import { useLogicState } from "@app/common/features/core/logic/use-logic-state";
import { PromptTemplateComposerLogic } from "./prompt-template-composer-logic";
import type { AIThinkingLevel } from "@app/common/features/prompt-templates/storage/types";
import { useUIContext } from "@/ui-scripts/context-provider";
import type { MemexEditorRef } from "@/features/editor/types";
import { MemexEditor } from "@/features/editor/ui";
import type { AIChatSelectedModel } from "@app/common/features/ai-chat/types";
import { AI_CHAT_AUTO_MODEL_ID } from "@app/common/features/ai-chat/constants";
import {
  UnifiedComposer,
  UNIFIED_CHAT_THREAD_COMPOSER_MIN_HEIGHT,
} from "@/features/shared-composer/ui/composer";
import { ReferenceActionTooltip } from "@/features/shared-composer/ui/reference-action-tooltip";
import {
  AIChatModelSelectorDropdown,
  formatModelSelectorLabel,
} from "@/features/agent-chat/ui/model-controls";
import type { AIChatModelPickerSource } from "@/features/agent-chat/types";
import type {
  ContentEntity,
  TagEntity,
} from "@app/common/features/page-interactions/types";
import type { JSONContent } from "@app/common/types/tiptap-json-content";
import { LazyTooltip } from "@/features/core/ui/components/lazy-tooltip";
import { AtSignIcon, HashIcon } from "@/features/icons";

type InlineReferenceSearchComponentModule = {
  default: (typeof import("@/features/search/ui/search-container"))["SearchComponent"];
};
type InlineTagPickerComponentModule = {
  default: (typeof import("@/features/tag-picker/ui"))["TagPicker"];
};
let inlineReferenceSearchComponentPromise: Promise<InlineReferenceSearchComponentModule> | null =
  null;
let inlineTagPickerComponentPromise: Promise<InlineTagPickerComponentModule> | null =
  null;
const loadInlineReferenceSearchComponent =
  (): Promise<InlineReferenceSearchComponentModule> => {
    inlineReferenceSearchComponentPromise ??=
      import("@/features/search/ui/search-container").then((module) => ({
        default: module.SearchComponent,
      }));

    return inlineReferenceSearchComponentPromise;
  };
const loadInlineTagPickerComponent =
  (): Promise<InlineTagPickerComponentModule> => {
    inlineTagPickerComponentPromise ??= import("@/features/tag-picker/ui").then(
      (module) => ({
        default: module.TagPicker,
      }),
    );

    return inlineTagPickerComponentPromise;
  };
const InlineReferenceSearchComponent = lazySurface(
  async () => (await loadInlineReferenceSearchComponent()).default,
);
const InlineTagPickerComponent = lazySurface(
  async () => (await loadInlineTagPickerComponent()).default,
);

/** The picker row that clears the template's model: it uses the chat's. */
const PROMPT_TEMPLATE_CHAT_MODEL_OPTION: AIChatSelectedModel = {
  id: AI_CHAT_AUTO_MODEL_ID,
  name: "Chat model",
};

interface PromptTemplateComposerProps {
  editorId: string;
  selectedModelValue: string;
  /** The saved name, shown until the model lists have loaded. */
  selectedModelName?: string;
  onSelectedModelChange: (
    value: string,
    model: AIChatSelectedModel | undefined,
  ) => void;
  selectedThinkingLevel: AIThinkingLevel;
  onSelectedThinkingLevelChange: (value: AIThinkingLevel) => void;
  modelPicker?: AIChatModelPickerSource;
  onConfirm: () => void;
  onCancel: () => void;
  placeholder?: string;
  editable?: boolean;
  focusWhenReady?: boolean;
  content?: JSONContent;
  onContentChanged?: (content: JSONContent) => void;
  onDraftContentChanged?: (content: JSONContent) => void;
  editMode?: "edit" | "view";
  isSearchOpen?: boolean;
  onSearchToggle?: (isOpen: boolean) => void;
  onSearchSelect?: (entity: ContentEntity) => Promise<void> | void;
  isTagPickerOpen?: boolean;
  onTagPickerToggle?: (isOpen: boolean) => void;
  onTagSelect?: (tag: TagEntity) => Promise<void> | void;
  hideFooterActions?: boolean;
  showModelSelectorWhenFooterHidden?: boolean;
}
export const PromptTemplateComposer = forwardRef<
  MemexEditorRef,
  PromptTemplateComposerProps
>((props, forwardedRef) => {
  const tooltipDeviceInfo = useSyncExternalStore(
    subscribeToBrowserDeviceInfo,
    getBrowserDeviceInfoSnapshot,
    getDefaultBrowserDeviceInfo,
  );

  const context = useUIContext();
  const globalState = useLogicState(context.globalLogic);
  const isMobile = globalState.isMobile;
  const logicInputs2 = {
    editorId: props.editorId,
    content: props.content,
    forwardedRef,
    onContentChanged: props.onContentChanged,
    onDraftContentChanged: props.onDraftContentChanged,
    onConfirm: props.onConfirm,
    onModelPickerOpen: props.modelPicker?.onOpen,
  };
  const { logic, state } = useLogic({
    LogicClass: PromptTemplateComposerLogic,
    deps: {},
    inputs: logicInputs2,
  });
  const {
    editorRef,
    setModelSelectorButtonElement,
    addContextButtonRef,
    setAddTagButtonElement,
    setEditorRef,
  } = logic;
  const {
    isModelDropdownOpen,
    isInitialDisplayReady,
    modelSelectorButtonElement,
    addTagButtonElement,
  } = state;

  const showActionBar =
    props.editMode === "edit" && props.hideFooterActions !== true;
  const showComposerModelSelector =
    (showActionBar || props.showModelSelectorWhenFooterHidden === true) &&
    props.editable !== false;
  const modelsByProvider = props.modelPicker?.modelsByProvider ?? {};
  const selectedModel = Object.values(modelsByProvider)
    .flat()
    .find((model) => model.id === props.selectedModelValue);
  const selectedModelName =
    selectedModel?.name?.trim() || props.selectedModelName?.trim();
  const selectedModelLabel = selectedModelName
    ? formatModelSelectorLabel(selectedModelName)
    : "Chat model";

  const mentionAction = (
    <>
      <LazyTooltip
        render={<span />}
        disabled={!tooltipDeviceInfo.shouldUseHoverInteractions}
        disableHoverablePopup
        delay={0}
        placement={"top"}
        offset={4}
        content={<ReferenceActionTooltip />}
      >
        <ButtonComponent
          ref={addContextButtonRef}
          disabled={props.editable === false}
          onClick={() => props.onSearchToggle?.(true)}
          variant={"ghost"}
          size="icon-sm"
        >
          <AtSignIcon className="shrink-0" />
        </ButtonComponent>
      </LazyTooltip>
      {props.editable !== false && props.isSearchOpen ? (
        <Suspense fallback={null}>
          <InlineReferenceSearchComponent
            displayContext="overlay-select"
            editorInstanceId={props.editorId}
            maxExpandedResultCardHeight="80vh"
            onSelect={(entity) => {
              props.onSearchToggle?.(false);
              void props.onSearchSelect?.(entity);
            }}
            onEscape={() => props.onSearchToggle?.(false)}
          />
        </Suspense>
      ) : null}
    </>
  );

  const tagAction = (
    <>
      <LazyTooltip
        render={<span />}
        disabled={!tooltipDeviceInfo.shouldUseHoverInteractions}
        disableHoverablePopup
        delay={0}
        placement={"top"}
        offset={4}
        content={"Reference tags to include all content tagged with them"}
      >
        <ButtonComponent
          ref={setAddTagButtonElement}
          disabled={props.editable === false}
          onClick={() => props.onTagPickerToggle?.(true)}
          variant={"ghost"}
          size="icon-sm"
        >
          <HashIcon className="shrink-0" />
        </ButtonComponent>
      </LazyTooltip>
      {props.editable !== false && props.isTagPickerOpen ? (
        <Suspense fallback={null}>
          <InlineTagPickerComponent
            targetRef={addTagButtonElement}
            onSelect={(tag) => {
              props.onTagPickerToggle?.(false);
              void props.onTagSelect?.(tag);
            }}
            onEscape={() => props.onTagPickerToggle?.(false)}
            placement="left-start"
            displayContext="editorFooter"
          />
        </Suspense>
      ) : null}
    </>
  );

  const modelSelector = (
    <div className={cn("flex items-center", undefined)}>
      <ButtonComponent
        aria-label={"Select prompt template model"}
        ref={setModelSelectorButtonElement}
        aria-haspopup={"menu"}
        aria-expanded={isModelDropdownOpen}
        onClick={() => logic.setModelDropdownOpen(!isModelDropdownOpen)}
        size={"sm"}
        className={cn("max-w-35 min-w-0", undefined)}
        variant={"secondary"}
      >
        <span
          className={cn(
            "block min-w-0 overflow-hidden text-ellipsis whitespace-nowrap text-foreground pointer-events-none",
            undefined,
          )}
        >
          {selectedModelLabel}
        </span>
      </ButtonComponent>
      {isModelDropdownOpen ? (
        <AIChatModelSelectorDropdown
          targetRef={modelSelectorButtonElement}
          onClose={() => logic.setModelDropdownOpen(false)}
          providers={props.modelPicker?.providers ?? []}
          modelsByProvider={modelsByProvider}
          defaultOption={PROMPT_TEMPLATE_CHAT_MODEL_OPTION}
          favoriteModelIds={props.modelPicker?.favoriteModelIds}
          onToggleFavoriteModel={props.modelPicker?.onToggleFavoriteModel}
          onRefreshModels={props.modelPicker?.onRefreshModels}
          isRefreshingModels={props.modelPicker?.isRefreshingModels}
          modelLoadError={props.modelPicker?.modelLoadError}
          onReconnectProvider={props.modelPicker?.onReconnectProvider}
          selectedModelValue={props.selectedModelValue}
          selectedThinkingLevel={props.selectedThinkingLevel}
          onSelectedModelChange={(value) =>
            props.onSelectedModelChange(
              value,
              Object.values(modelsByProvider)
                .flat()
                .find((model) => model.id === value),
            )
          }
          onSelectedThinkingLevelChange={props.onSelectedThinkingLevelChange}
          portalContainer={context.shadowRoot}
        />
      ) : null}
    </div>
  );

  return (
    <UnifiedComposer
      mode="chat-thread-composer"
      editMode={props.editMode}
      isMobile={isMobile}
      minHeight={UNIFIED_CHAT_THREAD_COMPOSER_MIN_HEIGHT}
      onInactiveBodyMouseDown={() =>
        editorRef.current?.focusWithoutHostScroll(true)
      }
      onActivationMouseDown={() =>
        editorRef.current?.focusWithoutHostScroll(true)
      }
      mentionAction={showActionBar ? mentionAction : undefined}
      tagAction={showActionBar ? tagAction : undefined}
      modelSelector={showComposerModelSelector ? modelSelector : undefined}
      isInitialDisplayReady={isInitialDisplayReady}
    >
      <MemexEditor
        ref={setEditorRef}
        editorId={props.editorId}
        content={props.content}
        editable={props.editable}
        focusWhenReady={props.focusWhenReady}
        context="agent-chat"
        placeholder={props.placeholder}
        showPlaceholderWhenReadOnly
        onContentChanged={logic.handleContentChanged}
        onConfirm={logic.handleConfirm}
        onCancel={props.onCancel}
        onInitialDisplayReady={logic.setInitialDisplayReady}
      />
    </UnifiedComposer>
  );
});
