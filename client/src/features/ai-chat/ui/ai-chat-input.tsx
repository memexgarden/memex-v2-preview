import { shouldIncludeBottomSystemSafeArea } from "@/features/core/utils/device-info";
import { Suspense, forwardRef, type CSSProperties } from "react";
import { Button } from "@/features/core/ui/coss/button";
import { cn } from "@/features/core/ui/coss/lib/utils";
import type { MemexEditorRef } from "@/features/editor/types";
import { useLogic } from "@/features/core/logic/use-logic";
import { useLogicState } from "@app/common/features/core/logic/use-logic-state";
import {
  AIChatComposerLogic,
  type AIChatComposerInputs,
} from "./ai-chat-composer-logic";
import type { AIChatInputProps } from "./ai-chat-input-props";
import { UnifiedComposer } from "@/features/core/ui/components/shared-composer/composer";
import { useUIContext } from "@/features/core/live/ui/context-provider";
import { getMemexUrl } from "@/features/core/utils/memex-url-utils";
import { ReferenceActionTooltip } from "@/features/core/ui/components/shared-composer/reference-action-tooltip";
import { AIChatComposerVoiceFooter } from "./composer-voice-footer";
import { LazyTooltip } from "@/features/core/ui/components/lazy-tooltip";
import {
  EditorVoiceInputTrigger,
  MemexEditor,
  SearchComponent,
  TagPicker,
} from "@/features/core/live/ui/ui-capabilities";
import { AtSignIcon, GlobeIcon, HashIcon } from "@/features/icons/ui";
import { AIChatInputModelSelector } from "./ai-chat-input-model-selector";
import { AIChatInputPrimaryAction } from "./ai-chat-input-primary-action";
import { AIChatModelPickerOverlay } from "./model-controls";

export const AIChatInput = forwardRef<MemexEditorRef, AIChatInputProps>(
  (props, ref) => {
    const context = useUIContext();
    const globalState = useLogicState(context.globalLogic);
    const isMobile = globalState.isMobile;
    const deviceInfo = globalState.deviceInfo;
    const { logic: chatLogic, ...composerProps } = props;
    const chatState = useLogicState(chatLogic);
    const composerUi = chatLogic.composer.getComposerUiState(
      props.editorId,
      chatState,
    );
    const { logic: composerLogic, state: composerState } = useLogic({
      LogicClass: AIChatComposerLogic,
      deps: {
        errorHandling: context.bgModules.errorHandling,
        composerEvents: chatLogic.events,
      },
      inputs: {
        composer: composerProps,
        isOpenRouterKeyManagerOpen: composerUi.isOpenRouterKeyManagerOpen,
        updateComposer: (composer) =>
          chatLogic.composer.updateComposer(composer),
        confirmComposer: (editorId) =>
          chatLogic.composer.onComposerConfirm(editorId),
        closeModelDropdown: (editorId) =>
          chatLogic.composer.setComposerModelDropdownOpen(editorId, false),
        activateComposer: (editorId) =>
          chatLogic.composer.onComposerActivation(editorId),
        changeComposerContent: (editorId, content) =>
          chatLogic.composer.onComposerContentChanged(editorId, content),
      } satisfies AIChatComposerInputs,
    });
    const composerVoiceInputLogic =
      props.logic.composer.getComposerVoiceInputLogic(props.editorId, props);
    const voiceInput = useLogicState(composerVoiceInputLogic);
    const voiceInputLogic = props.disableVoiceInput
      ? undefined
      : composerVoiceInputLogic;
    const isInstantExecuteFlow =
      props.logic.composer.hasPendingInstantExecuteCommand(
        props.editorId,
        chatState,
      ) || composerUi.instantExecute.confirmed;
    // A sent message is past the instant-execute bootstrap; its composer
    // never reports isRunning once the follow-up draft exists, so
    // `completed` cannot be relied on to restore the footer there.
    const hideComposerFooterForInstantExecute =
      isInstantExecuteFlow &&
      !composerUi.instantExecute.completed &&
      props.isActiveDraft !== false;

    const showActionBar =
      props.editMode === "edit" && props.hideFooterActions !== true;
    const showComposerFooterActions =
      showActionBar && !hideComposerFooterForInstantExecute;
    const showComposerModelSelector =
      (showActionBar || props.showModelSelectorWhenFooterHidden === true) &&
      !hideComposerFooterForInstantExecute &&
      props.hideModelSelector !== true;

    const modelPickerStyle: CSSProperties &
      Record<"--memex-model-picker-bottom-safe-area", string> = {
      "--memex-model-picker-bottom-safe-area":
        shouldIncludeBottomSystemSafeArea(deviceInfo)
          ? "env(safe-area-inset-bottom, 0px)"
          : "0px",
    };
    const canUseCustomModels = props.canUseCustomModels ?? true;

    const composerMode =
      props.isTopLevelUnifiedDraft || props.isUnifiedPrimaryComposer
        ? "chat-composer"
        : "chat-thread-composer";

    const mentionAction = (
      <>
        <LazyTooltip
          render={<span className="inline-flex" />}
          side={"top"}
          content={<ReferenceActionTooltip />}
        >
          <Button
            disabled={props.readOnly}
            onClick={() => composerLogic.openReferenceSearch()}
            aria-label={"Add reference"}
            variant="ghost"
            size="icon-sm"
          >
            <AtSignIcon className="shrink-0" />
          </Button>
        </LazyTooltip>
        {!props.readOnly && props.isSearchOpen && (
          <Suspense fallback={null}>
            <SearchComponent
              displayContext={"overlay-select"}
              editorInstanceId={props.editorId}
              maxExpandedResultCardHeight={"80vh"}
              onSelect={(entity) => {
                props.onSearchToggle?.(false);
                void props.onSearchSelect?.(entity);
              }}
              onEscape={() => props.onSearchToggle?.(false)}
            />
          </Suspense>
        )}
      </>
    );

    const webResultsAction =
      props.onIncludeWebResultsToggle != null ? (
        <LazyTooltip
          render={<span className="inline-flex" />}
          side={"top"}
          content={
            props.includeWebResults === false
              ? "Include web results: off"
              : "Include web results: on"
          }
        >
          <Button
            disabled={props.readOnly}
            onClick={props.onIncludeWebResultsToggle}
            aria-label={"Include web results"}
            aria-pressed={props.includeWebResults !== false}
            variant="ghost"
            size="icon-sm"
          >
            <GlobeIcon
              className={cn(
                "shrink-0",
                props.includeWebResults === false
                  ? "text-muted-foreground"
                  : "text-primary",
              )}
            />
          </Button>
        </LazyTooltip>
      ) : undefined;

    const tagAction = (
      <>
        <LazyTooltip
          render={<span className="inline-flex" />}
          side={"top"}
          content={"Reference tags to include all content tagged with them"}
        >
          <Button
            ref={(element) => composerLogic.setAddTagButtonElement(element)}
            disabled={props.readOnly}
            onClick={() => props.onTagPickerToggle?.(true)}
            variant="ghost"
            size="icon-sm"
          >
            <HashIcon className="shrink-0" />
          </Button>
        </LazyTooltip>
        {!props.readOnly && props.isTagPickerOpen && (
          <Suspense fallback={null}>
            <TagPicker
              targetRef={composerState.addTagButtonElement}
              onSelect={(tag) => {
                props.onTagPickerToggle?.(false);
                void props.onTagSelect?.(tag);
              }}
              onEscape={() => props.onTagPickerToggle?.(false)}
              placement={"left-start"}
              displayContext={"editorFooter"}
            />
          </Suspense>
        )}
      </>
    );

    /* Temporarily hidden while keeping share execution paths intact.
        const shareAction =
            (props.isTopLevelUnifiedDraft || props.isUnifiedPrimaryComposer) &&
            props.onShareThread != null ? (
                <ButtonComponent
                    type="tertiary"
                    size="sm"
                    onClick={props.onShareThread}
                    icon="share"
                    iconSize="16px"
                    ariaLabel="Share thread"
                    tooltip="Share thread"
                    tooltipPlacement="top"
                    disabled={props.isRunning === true || props.readOnly}
                />
            ) : null
        */
    const voiceFooter =
      voiceInputLogic && voiceInput.isExpanded ? (
        <AIChatComposerVoiceFooter voiceInputLogic={voiceInputLogic} />
      ) : undefined;

    const composer = (
      <div
        className={"contents"}
        onKeyDownCapture={(event) => composerLogic.handleKeyDownCapture(event)}
      >
        <UnifiedComposer
          appearance="chat"
          mode={composerMode}
          editMode={props.editMode}
          isMobile={isMobile}
          minHeight={props.minHeight}
          mobileMinHeight={props.mobileMinHeight}
          onInactiveBodyMouseDown={() =>
            props.logic.composer.onInactiveComposerMouseDown(props.editorId)
          }
          onActivationMouseDown={() =>
            props.logic.composer.onComposerActivation(props.editorId)
          }
          mentionAction={
            showComposerFooterActions && props.hideMentionAction !== true
              ? mentionAction
              : undefined
          }
          webResultsAction={
            showComposerFooterActions ? webResultsAction : undefined
          }
          modelSelector={
            showComposerModelSelector ? (
              <AIChatInputModelSelector
                props={props}
                composerLogic={composerLogic}
                composerState={composerState}
                isModelDropdownOpen={composerUi.isModelDropdownOpen}
              />
            ) : undefined
          }
          primaryAction={
            showComposerFooterActions && !props.hidePrimaryAction ? (
              <AIChatInputPrimaryAction
                props={props}
                composerLogic={composerLogic}
                composerState={composerState}
              />
            ) : undefined
          }
          voiceAction={
            showComposerFooterActions && voiceInputLogic ? (
              <EditorVoiceInputTrigger
                logic={voiceInput}
                voiceInputLogic={voiceInputLogic}
              />
            ) : undefined
          }
          footerOverride={voiceFooter}
          isInitialDisplayReady={
            props.showBeforeInitialDisplayReady === true ||
            composerUi.isInitialEditorDisplayReady
          }
        >
          {props.debugAskAIEnabled
            ? (context.services.logger.debug(
                "[AskAI][ai-chat-input] render editor",
                {
                  editorId: props.editorId,
                  editMode: props.editMode,
                  editable: props.editable,
                  focusWhenReady: props.focusWhenReady,
                  isRunning: props.isRunning,
                  isActiveDraft: props.isActiveDraft,
                },
              ),
              null)
            : null}
          <MemexEditor
            editorId={props.editorId}
            ref={(instance) =>
              props.logic.composer.setComposerEditorRef(
                props.editorId,
                instance,
                ref,
              )
            }
            focusWhenReady={props.focusWhenReady}
            keepTextInUse={props.keepTextInUse}
            onFocus={() => composerLogic.handleFocus()}
            onConfirm={(options) =>
              props.logic.composer.onComposerConfirm(props.editorId, options)
            }
            placeholder={props.placeholder}
            showPlaceholderWhenReadOnly
            editable={props.editable}
            content={props.content}
            onContentChanged={(content) =>
              composerLogic.handleContentChanged(content)
            }
            onCancel={props.onCancel}
            externalReferenceCounters={props.externalReferenceCounters}
            context={"agent-chat"}
            onReferenceSearchStateChange={props.onReferenceSearchStateChange}
            onInitialDisplayReady={() => {
              props.logic.composer.markComposerInitialDisplayReady(
                props.editorId,
              );
            }}
          />
        </UnifiedComposer>
      </div>
    );

    // Mounted from the first open on, so a closed composer skips its work.
    const openRouterKeyManagerOverlay =
      composerUi.isOpenRouterKeyManagerOpen ||
      composerState.hasOpenedOpenRouterKeyManager ? (
        <AIChatModelPickerOverlay
          isOpen={composerUi.isOpenRouterKeyManagerOpen}
          onClose={() =>
            props.logic.composer.setComposerOpenRouterKeyManagerOpen(
              props.editorId,
              false,
            )
          }
          openRouterKeyDraft={props.openRouterKeyDraft}
          openRouterKeyStatus={props.openRouterKeyStatus}
          isSavingOpenRouterKey={props.isSavingOpenRouterKey}
          openRouterKeyMutationResult={props.openRouterKeyMutationResult}
          openRouterKeyOptimisticStatus={props.openRouterKeyOptimisticStatus}
          onOpenRouterKeyDraftChange={props.onOpenRouterKeyDraftChange}
          onSaveOpenRouterKey={props.onSaveOpenRouterKey}
          onRemoveOpenRouterKey={props.onRemoveOpenRouterKey}
          availableModelsError={props.availableModelsError}
        />
      ) : null;

    if (!props.showAnonymousSignupGate) {
      return (
        <>
          {composer}
          {openRouterKeyManagerOverlay}
        </>
      );
    }

    return (
      <>
        <div
          data-testid={"ai-chat-anonymous-signup-gate"}
          className={cn("group/signup-gate", "relative w-full")}
        >
          <div>{composer}</div>
          <div
            className={
              "absolute inset-0 z-1 flex flex-col items-center justify-center gap-2 p-3 box-border text-center opacity-0 pointer-events-none group-hover/signup-gate:opacity-100 group-hover/signup-gate:pointer-events-auto group-focus-within/signup-gate:opacity-100 group-focus-within/signup-gate:pointer-events-auto"
            }
          >
            <span>Sign up to ask questions.</span>
            <Button
              onClick={() => {
                window.location.assign(getMemexUrl("/auth"));
              }}
              variant="default"
              size="sm"
            >
              {"Sign up"}
            </Button>
          </div>
        </div>
        {openRouterKeyManagerOverlay}
      </>
    );
  },
);
