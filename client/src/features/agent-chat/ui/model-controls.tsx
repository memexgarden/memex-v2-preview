import { CHAT_FONT_FAMILY } from "@/features/shared-composer/types";
import { useOverlay } from "@/features/core/ui/components/overlay";
import { Button } from "@/features/core/ui/coss/button";
import {
  Autocomplete,
  AutocompleteInput,
  AutocompleteItem,
  AutocompleteList,
} from "@/features/core/ui/coss/autocomplete";
import { useResponsiveOverlay } from "@/features/core/ui/components/responsive-menu/surface";
import { Separator } from "@/features/core/ui/coss/separator";
import { cn } from "@/features/core/ui/coss/lib/utils";
import { KeyDisplay } from "@/features/core/ui/components/key-display";
import { LazyTooltip } from "@/features/core/ui/components/lazy-tooltip";
import type { Placement } from "@/features/core/ui/components/overlay";
import { useRef, type FC } from "react";
import type {
  AIChatModelSpeed,
  AIChatSelectedModel,
  OpenRouterApiKeyStatus,
} from "@app/common/features/ai-chat/types";
import { FAVORITE_MODEL_HOTKEY_COUNT } from "../utils/favorite-model-hotkey";
import { formatAIChatModelNameWithoutProviderPrefix } from "../utils/model-provider-display";
import type { AIThinkingLevel } from "@app/common/features/prompt-templates/storage/types";
import { Popover, PopoverPopup } from "@/features/core/ui/coss/popover";
import { MobileBottomSheetPortal } from "@/features/mobile-bottom-sheet";
import { useUIContext } from "@/ui-scripts/context-provider";
import { useLogic } from "@/features/core/logic/use-logic";
import { useLogicState } from "@app/common/features/core/logic/use-logic-state";
import {
  AIChatModelSelectorDropdownLogic,
  OPENROUTER_RAIL_ID,
  formatPricePerMillion,
  getModelPickerView,
} from "./ai-chat-model-selector-dropdown-logic";
import type { AIChatModelPickerProvider } from "./model-selection";
import {
  ArrowDownToLineIcon,
  ArrowDownUpIcon,
  ArrowUpFromLineIcon,
  CheckIcon,
  SearchIcon,
  StarIcon,
} from "@/features/icons";
import { lazySurface } from "@/features/global-ui-state/ui/full-screen-overlay/lazy-surface";
import { ProviderIcon } from "./model-provider-icon";
import {
  getSelectedModelDisplayLabel,
  getSelectedModelDisplayName,
} from "./model-picker-model-label";
import { ModelPickerFooter } from "./model-picker-footer";
import { ModelPickerListNotices } from "./model-picker-list-notices";
import { ModelPickerProviderRail } from "./model-picker-provider-rail";
import { ModelPickerSortMenu } from "./model-picker-sort-menu";
import {
  ModelPickerOpenRouterKeyForm,
  type AIChatModelPickerOpenRouterKey,
} from "./model-picker-open-router-key-form";
import { ModelPickerReasoningPanel } from "./model-picker-reasoning-panel";

export interface AIChatModelSelectorDropdownProps {
  targetRef?: HTMLElement | null;
  settingsTitle?: string;
  placement?: Placement;
  offset?: number;
  width?: number | string;
  portalContainer?: HTMLElement | ShadowRoot;
  onClose: () => void;
  /** The rail's provider entries; favourites come first when given. */
  providers: AIChatModelPickerProvider[];
  /** Each provider's models; a model's id is its selection value. */
  modelsByProvider: Record<string, AIChatSelectedModel[]>;
  selectedModelValue: string;
  onSelectedModelChange: (value: string) => void;
  /**
   * A first row that is no model of a provider, such as a prompt
   * template's "use the chat model". It has no star.
   */
  defaultOption?: AIChatSelectedModel;
  /** Favourite model values in order; absent hides favourites. */
  favoriteModelIds?: string[];
  onToggleFavoriteModel?: (value: string) => void;
  selectedThinkingLevel?: AIThinkingLevel;
  onSelectedThinkingLevelChange?: (value: AIThinkingLevel) => void;
  selectedSpeed?: AIChatModelSpeed;
  onSelectedSpeedChange?: (value: AIChatModelSpeed) => void;
  /** Refreshes the model lists of a rail entry (favourites: all). */
  onRefreshModels?: (railId: string) => void | Promise<void>;
  isRefreshingModels?: boolean;
  modelLoadError?: string | null;
  onReconnectProvider?: (providerId: string) => void;
  onRequestModelAccessSetup?: () => void;
  /** The OpenRouter rail asks for a key while none is set. */
  openRouterKey?: AIChatModelPickerOpenRouterKey;
}

/** The chat's model lists and favourites, for other pickers such as templates. */
export type AIChatModelPickerSource = Pick<
  AIChatModelSelectorDropdownProps,
  | "providers"
  | "modelsByProvider"
  | "favoriteModelIds"
  | "onToggleFavoriteModel"
  | "onRefreshModels"
  | "isRefreshingModels"
  | "modelLoadError"
  | "onReconnectProvider"
> & {
  /** Loads the model lists when a picker opens. */
  onOpen?: () => void;
};

export interface AIChatModelPickerOverlayProps {
  isOpen: boolean;
  onClose: () => void;
  openRouterKeyDraft: string;
  openRouterKeyStatus?: OpenRouterApiKeyStatus | null;
  isSavingOpenRouterKey?: boolean;
  openRouterKeyMutationResult?: "saved" | "removed" | null;
  openRouterKeyOptimisticStatus?: OpenRouterApiKeyStatus | null;
  onOpenRouterKeyDraftChange: (value: string) => void;
  onSaveOpenRouterKey: () => void;
  onRemoveOpenRouterKey?: () => void;
  availableModelsError: string | null;
}

export const formatModelSelectorLabel =
  formatAIChatModelNameWithoutProviderPrefix;

// The OpenRouter key dialog loads when it first opens.
export const AIChatModelPickerOverlay = lazySurface(() =>
  import("./model-picker-overlay").then(
    (module) => module.AIChatModelPickerOverlay,
  ),
);

/**
 * The chat model picker, after T3 Code's: a rail of favourites and providers,
 * the searchable model list, the reasoning levels of the selected model, and
 * a footer with Standard or Fast and Refresh.
 */
export const AIChatModelSelectorDropdown: FC<
  AIChatModelSelectorDropdownProps
> = (props) => {
  const initialInputRef = useRef<HTMLInputElement>(null);
  const context = useUIContext();
  const globalState = useLogicState(context.globalLogic);
  const { logic, state } = useLogic({
    LogicClass: AIChatModelSelectorDropdownLogic,
    deps: {},
    inputs: {
      props,
      window: typeof window === "undefined" ? null : window,
    },
  });
  const view = getModelPickerView(props, state);
  const favoriteModelIds = props.favoriteModelIds ?? [];
  const portalContainer =
    props.portalContainer ??
    context.shadowRoot ??
    (typeof document === "undefined" ? undefined : document.body);
  const shouldRenderAsMobileSheet =
    (globalState.isMobile || state.shouldUseMobileSheet) &&
    portalContainer != null;
  const showsReasoning = props.onSelectedThinkingLevelChange != null;
  const { setSortButtonElement } = logic;
  const isOpenRouterRail = state.activeRailId === OPENROUTER_RAIL_ID;
  const sortOverlay = useResponsiveOverlay({
    kind: "menu",
    isOpen: state.isSortMenuOpen && isOpenRouterRail,
    targetRef: state.sortButtonElement,
    onClose: logic.closeSortMenu,
    placement: "bottom-end",
    portalContainer,
  });
  const displayedSpeed: AIChatModelSpeed = view.supportsFastMode
    ? (props.selectedSpeed ?? "standard")
    : "standard";
  const reasoning = showsReasoning ? (
    <ModelPickerReasoningPanel
      view={view}
      logic={logic}
      selectedThinkingLevel={props.selectedThinkingLevel}
      shouldRenderAsMobileSheet={shouldRenderAsMobileSheet}
    />
  ) : null;
  const content = (
    // oxlint-disable-next-line jsx-a11y/no-static-element-interactions -- Picker container captures bubbled Mod+D and Alt+1..9 shortcuts from the focusable controls inside.
    <div
      data-chat-provider-model-picker=""
      className="flex min-h-0 min-w-0 flex-col text-sm"
      style={{ fontFamily: CHAT_FONT_FAMILY }}
      onKeyDown={logic.handleKeyDown}
    >
      <div
        className={cn(
          "flex min-h-0 min-w-0",
          shouldRenderAsMobileSheet ? "h-72" : "h-86.5",
        )}
      >
        <ModelPickerProviderRail
          providers={props.providers}
          showsFavorites={Boolean(props.favoriteModelIds)}
          activeRailId={state.activeRailId}
          onValueChange={logic.setActiveRail}
        />
        <Separator orientation="vertical" />
        <div
          className={cn(
            "flex min-h-0 min-w-0 flex-col",
            shouldRenderAsMobileSheet ? "flex-1" : "w-100 shrink",
          )}
        >
          {view.showsOpenRouterKeyField && props.openRouterKey ? (
            <ModelPickerOpenRouterKeyForm
              openRouterKey={props.openRouterKey}
              modelLoadError={props.modelLoadError}
              initialInputRef={initialInputRef}
              logic={logic}
            />
          ) : (
            <Autocomplete
              inline
              open
              autoHighlight="always"
              keepHighlight
              mode="list"
              items={view.listModels}
              onItemHighlighted={logic.setHighlightedModel}
              itemToStringValue={(model) => getSelectedModelDisplayName(model)}
              value={state.query}
              onValueChange={logic.setQuery}
            >
              <div
                className={cn(
                  "flex items-center gap-2 p-2",
                  shouldRenderAsMobileSheet && "pt-4",
                )}
              >
                <div className="min-w-0 flex-1">
                  <AutocompleteInput
                    ref={initialInputRef}
                    showClear
                    startAddon={<SearchIcon />}
                    placeholder="Search models..."
                    aria-label="Search models"
                  />
                </div>
                {isOpenRouterRail ? (
                  <Button
                    ref={setSortButtonElement}
                    variant="outline"
                    size="icon"
                    aria-label="Sort models"
                    aria-haspopup="menu"
                    aria-expanded={state.isSortMenuOpen}
                    onClick={logic.toggleSortMenu}
                  >
                    <ArrowDownUpIcon />
                  </Button>
                ) : null}
              </div>
              {isOpenRouterRail ? (
                <ModelPickerSortMenu
                  overlay={sortOverlay}
                  anchor={state.sortButtonElement}
                  value={state.openRouterSort}
                  onValueChange={logic.setOpenRouterSort}
                />
              ) : null}
              <ModelPickerListNotices
                logic={logic}
                query={state.query}
                activeRailId={state.activeRailId}
                activeWarning={view.activeWarning}
                modelLoadError={props.modelLoadError}
                canReconnectProvider={Boolean(props.onReconnectProvider)}
                canRequestModelAccessSetup={Boolean(
                  props.onRequestModelAccessSetup,
                )}
                hasNoModels={view.listModels.length === 0}
              />
              <div className="flex min-h-0 flex-1 flex-col">
                <AutocompleteList>
                  {(model: AIChatSelectedModel) => {
                    const favoriteIndex = favoriteModelIds.indexOf(model.id);
                    const isFavorite = favoriteIndex >= 0;
                    return (
                      <AutocompleteItem
                        key={model.id}
                        value={model}
                        className={cn(
                          "group w-full min-w-0 cursor-pointer",
                          shouldRenderAsMobileSheet && "min-h-11",
                        )}
                        onClick={() => logic.selectModel(model.id)}
                      >
                        <ProviderIcon model={model} />
                        <span className="ms-2 min-w-0 flex-1 truncate">
                          {getSelectedModelDisplayLabel(model)}
                        </span>
                        {model.inputPricePerMillion != null &&
                        model.outputPricePerMillion != null ? (
                          <span className="ms-2 flex shrink-0 items-center gap-2 text-xs text-muted-foreground">
                            <span className="inline-flex items-center gap-1">
                              <ArrowDownToLineIcon className="size-3" />
                              {formatPricePerMillion(
                                model.inputPricePerMillion,
                              )}
                            </span>
                            <span className="inline-flex items-center gap-1">
                              <ArrowUpFromLineIcon className="size-3" />
                              {formatPricePerMillion(
                                model.outputPricePerMillion,
                              )}
                            </span>
                          </span>
                        ) : null}
                        {model.id === props.selectedModelValue ? (
                          <CheckIcon
                            aria-label="Selected"
                            className="ms-2 size-4 shrink-0"
                          />
                        ) : null}
                        {props.onToggleFavoriteModel &&
                        model.id !== props.defaultOption?.id ? (
                          <div
                            className={cn(
                              "ms-2 flex shrink-0",
                              !isFavorite &&
                                "opacity-0 group-hover:opacity-100 group-data-highlighted:opacity-100",
                            )}
                          >
                            <LazyTooltip
                              content={`${
                                isFavorite
                                  ? "Remove from favourites"
                                  : "Add to favourites"
                              } (${state.modKeyLabel}D)`}
                              render={
                                <Button
                                  variant="ghost"
                                  size="icon-xs"
                                  aria-label={
                                    isFavorite
                                      ? "Remove from favourites"
                                      : "Add to favourites"
                                  }
                                  aria-keyshortcuts={
                                    state.modKeyLabel === "⌘"
                                      ? "Meta+D"
                                      : "Control+D"
                                  }
                                  aria-pressed={isFavorite}
                                  onClick={(event) =>
                                    logic.handleFavoriteClick(event, model.id)
                                  }
                                />
                              }
                            >
                              <StarIcon
                                className={cn(isFavorite && "fill-current")}
                              />
                            </LazyTooltip>
                          </div>
                        ) : null}
                        {isFavorite &&
                        !shouldRenderAsMobileSheet &&
                        favoriteIndex < FAVORITE_MODEL_HOTKEY_COUNT ? (
                          <KeyDisplay
                            keys={[`${state.altKeyLabel}${favoriteIndex + 1}`]}
                          />
                        ) : null}
                      </AutocompleteItem>
                    );
                  }}
                </AutocompleteList>
              </div>
            </Autocomplete>
          )}
        </div>
        {reasoning && !shouldRenderAsMobileSheet ? (
          <>
            <Separator orientation="vertical" />
            {reasoning}
          </>
        ) : null}
      </div>
      {reasoning && shouldRenderAsMobileSheet ? (
        <>
          <Separator />
          {reasoning}
        </>
      ) : null}
      <Separator />
      <ModelPickerFooter
        logic={logic}
        displayedSpeed={displayedSpeed}
        supportsFastMode={view.supportsFastMode}
        canSelectSpeed={Boolean(props.onSelectedSpeedChange)}
        canRefreshModels={Boolean(props.onRefreshModels)}
        isRefreshingModels={props.isRefreshingModels}
      />
    </div>
  );
  const overlay = useOverlay({
    kind: "popover",
    // The phone sheet has its own overlay; an open popover without its popup would treat every press in the sheet as outside and close it.
    isOpen: !shouldRenderAsMobileSheet,
    onClose: props.onClose,
    targetRef: props.targetRef,
    placement: props.placement ?? "top-end",
    offset: props.offset ?? 8,
    width: props.width,
    portalContainer: props.portalContainer,
  });
  if (shouldRenderAsMobileSheet) {
    return (
      <MobileBottomSheetPortal
        portalContainer={portalContainer}
        ariaLabel={props.settingsTitle ?? "Select model"}
        contentVariant="content"
        initialFocus={() =>
          portalContainer.querySelector<HTMLInputElement>(
            "[data-chat-provider-model-picker] input",
          )
        }
        onClose={props.onClose}
      >
        {content}
      </MobileBottomSheetPortal>
    );
  }
  return (
    <Popover {...overlay.rootProps} modal={false}>
      <PopoverPopup
        anchor={props.targetRef ?? undefined}
        {...overlay.positionProps}
        portalProps={overlay.portalProps}
        {...overlay.popupProps}
        {...overlay.focusProps}
        initialFocus={initialInputRef}
        padding="none"
        className="overflow-hidden"
        style={{
          width: props.width,
          fontFamily: CHAT_FONT_FAMILY,
        }}
      >
        {content}
      </PopoverPopup>
    </Popover>
  );
};
