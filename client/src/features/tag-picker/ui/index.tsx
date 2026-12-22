import {
  ScrollAreaPrimitive,
  ScrollBar,
} from "@/features/core/ui/coss/scroll-area";
import { useOverlay } from "@/features/core/ui/components/overlay";
import { cn } from "@/features/core/ui/coss/lib/utils";
import {
  Suspense,
  useEffect,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { Popover, PopoverPopup } from "@/features/core/ui/coss/popover";
import { useLogic } from "@/features/core/logic/use-logic";
import { useLogicState } from "@app/common/features/core/logic/use-logic-state";
import { TagPickerLogic } from "./tag-picker-logic";
import { getUntracked } from "proxy-compare";
import {
  pickShownContentEntities,
  shouldEnableListModeToggle,
} from "./tree-model";
import { getFlatFilterTagNodes } from "./visible-nodes";
import { useUIContext } from "@/ui-scripts/context-provider";
import { buildLoadedContentEntityCacheEntries } from "@/ui-scripts/content-entity-cache";
import { shouldIncludeBottomSystemSafeArea } from "@/features/ui-environment/device-info";
import { ContextualActionHeader } from "@/features/contextual-actions/ui";
import { TagPickerItemConfirmation } from "./tag-picker-item-confirmation";
import { lazySurface } from "@/features/global-ui-state/ui/full-screen-overlay/lazy-surface";
import { useFeatureFlag } from "@/features/feature-flags/ui";
import { NAMED_ENTITY_INDEXING_FEATURE_FLAG_ID } from "@app/common/features/feature-flags/types";
import type { TagPickerProps } from "./tag-picker-props";
import { TagPickerDragPreview } from "./tag-picker-drag-preview";
import {
  getAutoTaggingStatus,
  getTagListStyle,
} from "./tag-picker-list-display-state";
import { TagPickerListContent } from "./tag-picker-list-content";
import { TagPickerMenuOverlays } from "./tag-picker-menu-overlays";
import { buildTagPickerResourceRows } from "./tag-picker-resource-rows";
import { TagPickerSearchContainer } from "./tag-picker-search-container";
import { renderStandaloneViewRow } from "./tag-picker-view-rows";

const AutoTaggingManagerOverlay = lazySurface(
  async () =>
    (await import("@/features/auto-tagging/ui")).AutoTaggingManagerOverlay,
);

export const TagPicker = (props: TagPickerProps) => {
  const context = useUIContext();
  const tagsState = useLogicState(context.globalLogic.plugins.tags);
  const viewsState = useLogicState(context.globalLogic.plugins.views);
  const autoTaggingState = useLogicState(
    context.globalLogic.plugins.autoTagging,
  );
  const globalState = useLogicState(context.globalLogic);
  // The list filters over every tag. Raw maps cost no read tracking per tag; the picker follows them by identity.
  const tagEntities =
    getUntracked(tagsState.tagEntities) ?? tagsState.tagEntities;
  const tagFolders = getUntracked(tagsState.tagFolders) ?? tagsState.tagFolders;
  const views = viewsState.views;
  const autoTaggingRulesById = autoTaggingState.rulesById;
  const deviceInfo = globalState.deviceInfo;
  const currentContentEntity = globalState.currentContentEntity;
  const contentEntities = pickShownContentEntities(
    globalState,
    props.contentIds,
  );
  const userId = globalState.user?.id;
  const shouldUseHoverInteractions = deviceInfo.shouldUseHoverInteractions;
  const isTouchMode = !shouldUseHoverInteractions;
  const shouldUseTouchRowInteractions = isTouchMode;
  const isMobileFullscreen = props.fullscreen === true && isTouchMode;
  const inputSize = isTouchMode ? "md" : "sm";
  const includeBottomSafeArea =
    props.includeBottomSafeArea ??
    shouldIncludeBottomSystemSafeArea(deviceInfo);
  const tagListStyle = getTagListStyle({
    includeBottomSafeArea,
    edgeToEdgeList: props.edgeToEdgeList,
    fullscreenFooterInset: props.fullscreenFooterInset,
    noPopout: props.noPopout,
  });
  const canUseNamedEntities = useFeatureFlag(
    NAMED_ENTITY_INDEXING_FEATURE_FLAG_ID,
  );

  const logicProps = {
    events: context.events,
    uiCapabilities: context.uiCapabilities,
    shadowRoot: context.shadowRoot,
    ...props,
    contentEntityCache: {
      buildLoadedContentEntityCacheEntries,
    },
    canUseNamedEntities,
  };
  const logicInputs1: ConstructorParameters<
    typeof TagPickerLogic
  >[0]["initialInputs"] = logicProps;
  const { logic, state } = useLogic({
    LogicClass: TagPickerLogic,
    deps: {
      services: context.services,
      globalLogic: context.globalLogic,
      bgModules: context.bgModules,
      storage: context.storage,
    },
    inputs: logicInputs1,
  });
  const { setTagListElement } = logic;
  const renderSnapshot = {
    state,
    props: logicProps,
    globalState: {
      currentContentEntity,
      contentEntities,
      user: userId == null ? null : { id: userId },
    },
    tags: { tagEntities, tagFolders },
    views: { views },
  };

  // Effect: document "click" listener that closes the open folder plus menus on a click anywhere.
  useEffect(() => {
    const handleClickOutside = () => logic.closePlusMenus();
    if (state.openPlusMenuFolderIds.size > 0) {
      document.addEventListener("click", handleClickOutside);
    }
    return () => document.removeEventListener("click", handleClickOutside);
  }, [state.openPlusMenuFolderIds, logic]);

  const usesFlatFilterList =
    props.displayContext === "searchFilters" &&
    props.hideFolders === true &&
    !(
      state.listMode === "lastUsed" &&
      shouldEnableListModeToggle(renderSnapshot)
    );
  const displayedNodes = usesFlatFilterList
    ? getFlatFilterTagNodes(
        {
          props: {
            libraryResources: props.libraryResources,
            tagEntities: props.tagEntities,
            selectedTagIds: props.selectedTagIds,
            canUseNamedEntities,
          },
          tags: { tagEntities, tagFolders },
          state: {
            serverTagIds: state.serverTagIds,
            serverTagsLoadState: state.serverTagsLoadState,
          },
        },
        state.query,
        props.readOnly,
      )
    : logic.getVisibleNodes(renderSnapshot);
  const displayedViews = logic.getVisibleViews(renderSnapshot);
  const shouldShowViewMode = logic.shouldEnableViewMode(renderSnapshot);
  const shouldShowListModeToggle =
    logic.shouldShowListModeToggle(renderSnapshot);
  const selectedTagIds =
    props.displayContext === "searchFilters" && !props.contentIds
      ? new Set(props.selectedTagIds ?? [])
      : logic.getSelectedTagIds(renderSnapshot);
  const { isAutoTagging, hasAutoTaggingFailure } = getAutoTaggingStatus({
    autoTaggingRulesById,
    contentIds: props.contentIds,
    contentProcessingByEntityId: globalState.contentProcessingByEntityId,
  });
  const currentUserId = userId?.trim();
  const stopKeyPropagation = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    event.stopPropagation();
  };

  const lowerSearch = state.query.trim().toLowerCase();
  const hasExactMatch = displayedNodes.some(
    (node) => node.name.toLowerCase() === lowerSearch,
  );
  const canCreate = !!lowerSearch && !hasExactMatch;
  const isReadOnly = props.readOnly === true;
  const isTagOnlyPicker = props.hideFolders === true;
  const allowAutoTagRuleActions = props.allowAutoTagRuleActions !== false;
  const shouldShowFavoritesAddControl =
    props.displayContext === "searchFilters" &&
    props.noPopout === true &&
    !isReadOnly &&
    !isTagOnlyPicker;
  const shouldRenderFavoriteAddPopout =
    props.noPopout === true &&
    state.favoriteAddMode != null &&
    state.favoriteAddPopoutTarget != null;
  const inlineFavoriteAddMode = shouldRenderFavoriteAddPopout
    ? undefined
    : state.favoriteAddMode;
  const shouldShowPickerSearch = inlineFavoriteAddMode !== "view";
  const shouldRenderPickerSearch =
    props.displayContext !== "editor" &&
    shouldShowPickerSearch &&
    props.hideSearchField !== true;
  const shouldAutoFocusSearch =
    props.autoFocusSearch !== false &&
    (!props.noPopout || props.autoFocusSearch === true);
  // Effect: animation frame that focuses the search field after it renders, without scrolling.
  useEffect(() => {
    if (!shouldRenderPickerSearch || !shouldAutoFocusSearch) {
      return;
    }

    const frame = window.requestAnimationFrame(logic.focusSearchWithoutScroll);

    return () => window.cancelAnimationFrame(frame);
  }, [logic, shouldAutoFocusSearch, shouldRenderPickerSearch]);

  const favoriteAddViews = props.favoriteAddViews ?? [];
  const isMobileEditMode = isMobileFullscreen && state.isMobileEditMode;
  const fullscreenHeaderMode = props.fullscreenHeaderMode ?? "back";

  const { resourcePickerRows, resolveResourcePickerRow, rowMenu } =
    buildTagPickerResourceRows({
      displayedNodes,
      state,
      logic,
      renderSnapshot,
      selectedTagIds,
      selectedViewId: props.selectedViewId,
      isReadOnly,
      isTagOnlyPicker,
      isTouchMode,
      isMobileEditMode,
      allowAutoTagRuleActions,
      currentUserId,
      stopKeyPropagation,
    });

  const menuOverlay1 = useOverlay({
    kind: "menu",
    isOpen: Boolean(state.favoriteAddMenuTarget),
    onClose: logic.closeFavoriteAddMenu,
    targetRef: state.favoriteAddMenuTarget,
    placement: "bottom-end",
    portalContainer: context.shadowRoot,
  });
  const popoverOverlay1 = useOverlay({
    kind: "popover",
    isOpen: Boolean(
      shouldRenderFavoriteAddPopout && state.favoriteAddMode !== "tag",
    ),
    onClose: logic.closeFavoriteAddPopout,
    targetRef: state.favoriteAddPopoutTarget,
    placement: props.placement,
  });
  const isPaginatedTagList =
    props.libraryResources == null &&
    props.tagEntities == null &&
    (usesFlatFilterList ||
      (shouldShowListModeToggle && state.listMode === "lastUsed") ||
      state.query.trim().length > 0);
  const isSearchingServerTags =
    props.libraryResources == null &&
    props.tagEntities == null &&
    state.serverTagsLoadState === "running" &&
    !state.isLoadingMoreServerTags;
  const tagLoadError =
    state.serverTagsLoadState === "error"
      ? (state.serverTagsLoadError ?? "Could not load tags")
      : state.loadState === "error"
        ? (state.loadError ?? "Could not load tags")
        : null;

  const viewRowContext = {
    state,
    logic,
    renderSnapshot,
    selectedTagIds,
    selectedViewId: props.selectedViewId,
    isTouchMode,
    shouldUseHoverInteractions,
    allowAutoTagRuleActions,
    currentUserId,
  };

  // The list's rows, in the sidebar's scroll or in the picker's own scroll area.
  const tagListContent = (
    <TagPickerListContent
      pickerProps={props}
      state={state}
      logic={logic}
      tagListStyle={tagListStyle}
      isAutoTagging={isAutoTagging}
      hasAutoTaggingFailure={hasAutoTaggingFailure}
      inlineFavoriteAddMode={inlineFavoriteAddMode}
      favoriteAddViews={favoriteAddViews}
      isTouchMode={isTouchMode}
      shouldShowListModeToggle={shouldShowListModeToggle}
      displayedViews={displayedViews}
      renderViewRow={(view, index) =>
        renderStandaloneViewRow({ context: viewRowContext, view, index })
      }
      tagLoadError={tagLoadError}
      displayedNodeCount={displayedNodes.length}
      isSearchingServerTags={isSearchingServerTags}
      canCreate={canCreate}
      isReadOnly={isReadOnly}
      isTagOnlyPicker={isTagOnlyPicker}
      resourcePickerRows={resourcePickerRows}
      resolveResourcePickerRow={resolveResourcePickerRow}
      shouldUseTouchRowInteractions={shouldUseTouchRowInteractions}
      shouldUseHoverInteractions={shouldUseHoverInteractions}
      imageResolverBgModules={props.imageResolverBgModules ?? context.bgModules}
      isPaginatedTagList={isPaginatedTagList}
    />
  );
  const inner = (
    <>
      <TagPickerDragPreview logic={logic} />
      <div
        data-feature-part={"PickerContainer"}
        className={cn(
          "flex flex-col overflow-visible flex-1",
          props.displayContext === "searchFilters"
            ? cn(
                "",
                "w-full",
                "min-w-0",
                "max-w-full",
                "max-h-none",
                "flex-auto",
              )
            : "",
          props.maxHeight ? cn("overflow-x-hidden", "overflow-y-auto") : "",
          undefined,
        )}
        style={{
          minWidth: "100%",
          width: props.fullscreen ? "100%" : "auto",
          height: props.fullscreen ? "100%" : "auto",
          padding: props.surfacePadding ?? "0",
          maxHeight: props.fullscreen
            ? "none"
            : (props.maxHeight ??
              (props.displayContext === "searchFilters" && props.noPopout
                ? "none"
                : props.noPopout
                  ? "400px"
                  : // Fits the popover's available height (minus its py-4 and border) so the list scrolls, not the popover.
                    "min(400px, calc(var(--available-height, 400px) - 2rem - 2px))")),
        }}
      >
        {props.fullscreen && !props.hideFullscreenHeader && (
          <ContextualActionHeader
            className="bg-transparent"
            title={props.fullscreenTitle ?? "Tags"}
            onBack={logic.closePopout}
            hideBackButton={fullscreenHeaderMode === "rightClose"}
            onClose={
              fullscreenHeaderMode === "rightClose"
                ? logic.closePopout
                : undefined
            }
            closeAriaLabel="Close tag picker"
            backAriaLabel={
              isMobileFullscreen && state.isMobileEditMode
                ? "Exit tag edit mode"
                : "Close tag picker"
            }
          />
        )}
        <TagPickerSearchContainer
          pickerProps={props}
          state={state}
          logic={logic}
          isTouchMode={isTouchMode}
          isMobileFullscreen={isMobileFullscreen}
          isReadOnly={isReadOnly}
          shouldRenderPickerSearch={shouldRenderPickerSearch}
          shouldShowListModeToggle={shouldShowListModeToggle}
          shouldShowViewMode={shouldShowViewMode}
          shouldShowFavoritesAddControl={shouldShowFavoritesAddControl}
          inlineFavoriteAddMode={inlineFavoriteAddMode}
          stopKeyPropagation={stopKeyPropagation}
        />
        {props.scrollsWithContainer === true ? (
          <div
            ref={setTagListElement}
            onDragOver={logic.handleListDragOver}
            onDrop={logic.handleListDrop}
            data-feature-part={"TagList"}
            className="relative flex w-full min-w-0 flex-col"
          >
            {tagListContent}
          </div>
        ) : (
          <ScrollAreaPrimitive.Root
            ref={setTagListElement}
            onDragOver={logic.handleListDragOver}
            onDrop={logic.handleListDrop}
            data-feature-part={"TagList"}
            className={cn(
              "relative flex size-full min-h-0 min-w-0 flex-1 flex-col",
              props.displayContext === "editor" && "max-h-100",
              // In a sheet the list takes the touch scrolling.
              props.fullscreen && "min-h-0 touch-auto",
              props.displayContext === "searchFilters" &&
                props.noPopout &&
                "w-full max-w-full flex-auto",
            )}
          >
            <ScrollAreaPrimitive.Viewport
              data-slot="scroll-area-viewport"
              onScroll={logic.handleTagListScroll}
              className="h-full touch-pan-y touch-pinch-zoom overflow-x-hidden! outline-none transition-shadow focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background"
            >
              <ScrollAreaPrimitive.Content
                data-slot="scroll-area-content"
                className="min-w-0!"
              >
                {tagListContent}
              </ScrollAreaPrimitive.Content>
            </ScrollAreaPrimitive.Viewport>
            <ScrollBar orientation="vertical" />
          </ScrollAreaPrimitive.Root>
        )}
      </div>
      {shouldRenderFavoriteAddPopout && state.favoriteAddMode === "tag" ? (
        <TagPicker
          key={`favorite-add-${state.favoriteAddMode}-${state.favoriteAddFolderId ?? "root"}`}
          {...props}
          noPopout={false}
          targetRef={state.favoriteAddPopoutTarget}
          initialFavoriteAddMode={state.favoriteAddMode}
          initialFavoriteAddFolderId={state.favoriteAddFolderId}
          forcedListMode="lastUsed"
          contentIds={[]}
          selectedTagIds={[]}
          onSelect={undefined}
          initialQuery=""
          query={undefined}
          onQueryChange={undefined}
          hideSearchField={false}
          edgeToEdgeList={false}
          scrollsWithContainer={false}
          onSearchHandleChange={undefined}
          onFavoriteAddPinnedChange={undefined}
          autoFocusSearch
          onEscape={logic.closeFavoriteAddPopout}
          onFavoriteAddComplete={logic.closeFavoriteAddPopout}
          onSurfaceElementChange={undefined}
        />
      ) : null}
      <TagPickerMenuOverlays
        state={state}
        logic={logic}
        shadowRoot={context.shadowRoot}
        isTouchMode={isTouchMode}
        favoriteAddViews={favoriteAddViews}
        shouldRenderFavoriteAddPopout={shouldRenderFavoriteAddPopout}
        popoverOverlay1={popoverOverlay1}
        menuOverlay1={menuOverlay1}
        rowMenu={rowMenu}
      />
      {state.autoTaggingManagerInitialAddTagId != null ? (
        <Suspense fallback={null}>
          <AutoTaggingManagerOverlay
            isOpen
            initialAddTagId={state.autoTaggingManagerInitialAddTagId}
            renderTagPicker={TagPicker}
            onClose={logic.closeAutoTaggingManager}
          />
        </Suspense>
      ) : null}
      <TagPickerItemConfirmation
        state={state}
        logic={logic}
        documentSurface={context.shadowRoot ? "injected" : undefined}
      />
    </>
  );

  const popoverOverlay2 = useOverlay({
    kind: "popover",
    isOpen: !props.noPopout,
    onClose: logic.closePopout,
    targetRef: props.targetRef,
    virtualReference: props.virtualReference,
    onSurfaceElementChange: props.onSurfaceElementChange,
    placement: props.placement,
  });

  if (props.noPopout) {
    return inner;
  }

  return (
    <Popover {...popoverOverlay2.rootProps} modal={false}>
      <PopoverPopup
        anchor={props.virtualReference ?? props.targetRef ?? undefined}
        {...popoverOverlay2.positionProps}
        portalProps={popoverOverlay2.portalProps}
        {...popoverOverlay2.popupProps}
        {...popoverOverlay2.focusProps}
        // In an editor the `#` trigger keeps the caret: typing filters the tags and the editor forwards the arrow keys.
        initialFocus={props.displayContext !== "editor"}
        className="w-70 overflow-hidden"
      >
        {inner}
      </PopoverPopup>
    </Popover>
  );
};
