import type { ResultCardActions, ResultCardLogicState } from "./logic-state";
import type { CardMouseEvent as MouseEvent } from "./shell-event-types";
import { observeResize } from "@/features/core/logic/observe-resize";
import { getCanonicalContentEntityId } from "@/ui-scripts/content-entity-cache";
import {
  lazyContentEntityTagPickerOverlay,
  lazyTagPicker,
} from "@/ui-scripts/lazy-ui-modules";
import { resolveEntityFromCache } from "@/utils/content-entity";
import type { ResultCardCore } from "./result-card-core";
import type { ResultCardElements } from "./result-card-elements";
import type { ResultCardOverlays } from "./result-card-overlays";
import type { ResultCardPreloads } from "./result-card-preloads";
import type { ResultCardClickSuppression } from "./result-card-click-suppression";

export interface ResultCardTagsContext extends Pick<
  ResultCardCore,
  "commitState" | "getInputs" | "getState" | "setState"
> {
  readonly elements: Pick<
    ResultCardElements,
    | "actionMenuTriggerRef"
    | "firstTagPillRef"
    | "setTagButtonElement"
    | "tagButtonRef"
    | "unsortedPillRef"
  >;
  readonly overlays: Pick<
    ResultCardOverlays,
    "closeActionMenu" | "closeMobileActionSheet"
  >;
  readonly preloads: Pick<ResultCardPreloads, "reportInteractivePreloadError">;
  readonly suppression: Pick<
    ResultCardClickSuppression,
    "armNextCardClickSuppression"
  >;
}

/** The tag picker and the tag row of a result card. */
export function createResultCardTags(ctx: ResultCardTagsContext) {
  let streamedTagGroupHeight: number | null = null;

  const observeStreamedTagLayout = (onHeightChange: () => void) => {
    const pill = ctx.elements.firstTagPillRef.current;
    const group = pill?.parentElement;
    if (pill == null || group == null) {
      if (streamedTagGroupHeight !== 0) {
        streamedTagGroupHeight = 0;
        onHeightChange();
      }
      return;
    }
    let groupHeight = 0;
    let pillHeight = 0;
    return observeResize([group, pill], (entries) => {
      for (const entry of entries) {
        const height = Math.round(
          entry.borderBoxSize[0]?.blockSize ?? entry.contentRect.height,
        );
        if (entry.target === pill) pillHeight = height;
        if (entry.target === group) groupHeight = height;
      }
      if (pillHeight === 0 || groupHeight === 0) return;
      const wrappedHeight = groupHeight >= 2 * pillHeight ? groupHeight : null;
      if (wrappedHeight === streamedTagGroupHeight) return;
      streamedTagGroupHeight = wrappedHeight;
      onHeightChange();
    });
  };

  const resolveTagPickerTargetPlacement = (
    anchor: ResultCardLogicState["tagPickerAnchor"],
  ): {
    target: HTMLElement | null;
    placement: ResultCardLogicState["resolvedTagPickerPlacement"];
  } => {
    const buttonTarget = ctx.elements.tagButtonRef.current;
    const target =
      anchor === "footer"
        ? (ctx.elements.unsortedPillRef.current ??
          ctx.elements.firstTagPillRef.current ??
          buttonTarget)
        : buttonTarget;

    return {
      target,
      placement: target === buttonTarget ? "left-start" : "bottom-start",
    };
  };

  const updateResolvedTagPickerTarget = (
    isTagPickerOpen = ctx.getState().isTagPickerOpen,
    tagPickerAnchor = ctx.getState().tagPickerAnchor,
  ) => {
    if (!isTagPickerOpen) {
      if (ctx.getState().resolvedTagPickerTarget != null) {
        ctx.setState({ resolvedTagPickerTarget: null });
      }
      return;
    }

    const nextTargetPlacement =
      resolveTagPickerTargetPlacement(tagPickerAnchor);

    if (
      ctx.getState().resolvedTagPickerTarget !== nextTargetPlacement.target ||
      ctx.getState().resolvedTagPickerPlacement !==
        nextTargetPlacement.placement
    ) {
      ctx.setState({
        resolvedTagPickerTarget: nextTargetPlacement.target,
        resolvedTagPickerPlacement: nextTargetPlacement.placement,
      });
    }
  };

  const syncTagRowLayout = (params: {
    heightMeasurementKey: string | undefined;
    pendingTagCount: number;
    isBrowseResult: boolean;
    isGrid: boolean;
    onResultCardHeightMayChange?: (
      key: string,
      reason?: "expanded" | "collapsed" | "tags",
    ) => void;
  }): (() => void) | undefined => {
    updateResolvedTagPickerTarget();
    if (
      params.heightMeasurementKey == null ||
      params.pendingTagCount > 0 ||
      params.onResultCardHeightMayChange == null
    ) {
      return undefined;
    }
    if (params.isBrowseResult && params.isGrid) {
      const key = params.heightMeasurementKey;
      const notify = params.onResultCardHeightMayChange;
      return observeStreamedTagLayout(() => notify(key, "tags"));
    }
    params.onResultCardHeightMayChange(params.heightMeasurementKey);
    return undefined;
  };

  const closeTagPicker = () => {
    ctx.suppression.armNextCardClickSuppression();
    ctx.commitState({
      isTagPickerOpen: false,
      resolvedTagPickerTarget: null,
      tagPickerSurfaceElement: null,
    });
  };

  const setTagPickerSurfaceElement = (element: HTMLElement | null) => {
    if (ctx.getState().tagPickerSurfaceElement === element) {
      return;
    }

    ctx.setState({ tagPickerSurfaceElement: element });
  };

  const startTagPickerModuleLoad = () => {
    const target = ctx.getInputs().usesTouchOverlays
      ? lazyContentEntityTagPickerOverlay
      : lazyTagPicker;
    if (target.getLoaded() == null) {
      void target.load().catch((error) => {
        ctx.preloads.reportInteractivePreloadError(
          error,
          "result-card:preload-tag-picker",
        );
      });
    }
  };

  const openTagPickerFromButton = (event?: MouseEvent) => {
    event?.stopPropagation();
    startTagPickerModuleLoad();
    const targetPlacement = resolveTagPickerTargetPlacement("button");
    ctx.commitState({
      tagPickerAnchor: "button",
      resolvedTagPickerTarget: targetPlacement.target,
      resolvedTagPickerPlacement: targetPlacement.placement,
      isTagPickerOpen: true,
      isActionMenuOpen: false,
    });
  };

  const openTagPickerFromFooter = (event?: MouseEvent) => {
    event?.stopPropagation();
    startTagPickerModuleLoad();
    const targetPlacement = resolveTagPickerTargetPlacement("footer");
    ctx.commitState({
      tagPickerAnchor: "footer",
      resolvedTagPickerTarget: targetPlacement.target,
      resolvedTagPickerPlacement: targetPlacement.placement,
      isTagPickerOpen: true,
      isActionMenuOpen: false,
    });
  };

  const openMobileTagPicker = () => {
    ctx.overlays.closeMobileActionSheet();
    startTagPickerModuleLoad();
    const targetPlacement = resolveTagPickerTargetPlacement("button");
    ctx.commitState({
      tagPickerAnchor: "button",
      resolvedTagPickerTarget: targetPlacement.target,
      resolvedTagPickerPlacement: targetPlacement.placement,
      isTagPickerOpen: true,
    });
  };

  const handleOpenTagPickerFromFooter = (
    event: MouseEvent | undefined,
    params?: {
      primeTagPickerContentEntityCache?: () => void;
    },
  ) => {
    params?.primeTagPickerContentEntityCache?.();
    openTagPickerFromFooter(event);
  };

  const handleOpenMobileTagPicker = () => {
    primeTagPickerContentEntityCache();
    openMobileTagPicker();
  };

  const handleTagMenuClick = (event: MouseEvent<HTMLElement>): void => {
    const target =
      event.currentTarget instanceof HTMLButtonElement
        ? event.currentTarget
        : undefined;
    if (target != null) {
      ctx.elements.setTagButtonElement(target);
    }
    event.stopPropagation();
    ctx.overlays.closeActionMenu();
    runTagAction(target);
  };

  const runTagAction = (target?: HTMLButtonElement): void => {
    const trigger = target ?? ctx.elements.actionMenuTriggerRef.current;
    if (trigger instanceof HTMLButtonElement) {
      ctx.elements.setTagButtonElement(trigger);
    }
    primeTagPickerContentEntityCache();
    openTagPickerFromButton();
  };

  const primeTagPickerContentEntityCache = (): void => {
    const { entity, rawContentEntitiesById, addContentEntitiesToCache } =
      ctx.getInputs();
    const { loadedContentEntitiesById } = ctx.getState();
    const cachedEntity =
      resolveEntityFromCache(loadedContentEntitiesById, entity.id) ??
      (rawContentEntitiesById &&
        resolveEntityFromCache(rawContentEntitiesById, entity.id));
    const canonicalId =
      getCanonicalContentEntityId(cachedEntity ?? entity) ?? entity.id;
    if (
      loadedContentEntitiesById[canonicalId] != null ||
      rawContentEntitiesById?.[canonicalId] != null
    ) {
      return;
    }
    addContentEntitiesToCache?.([cachedEntity ?? entity]);
  };

  const setHoveringTagId = (hoveringTagId: string | null) => {
    ctx.commitState({ hoveringTagId });
  };

  const handleTagMouseEnter = (tagId: string, disableActions?: boolean) => {
    if (!disableActions) {
      setHoveringTagId(tagId);
    }
  };

  const handleTagMouseLeave = () => {
    setHoveringTagId(null);
  };

  const handleTagFilterClick = (
    tagId: string,
    event: MouseEvent,
    params: {
      disableActions?: boolean;
      onAddTagFilterAndOpenSidebar?: ResultCardActions["addTagFilterAndOpenSidebar"];
    },
  ) => {
    event.stopPropagation();
    if (params.disableActions) {
      return;
    }
    params.onAddTagFilterAndOpenSidebar?.(tagId);
  };

  const handleTagRemoveClick = (
    tagId: string,
    event: MouseEvent,
    params: {
      contentId: string;
      disableActions?: boolean;
      onRemoveTag?: ResultCardActions["removeTag"];
    },
  ) => {
    event.stopPropagation();
    if (params.disableActions) {
      return;
    }
    params.onRemoveTag?.(params.contentId, tagId);
  };

  return {
    updateResolvedTagPickerTarget,
    syncTagRowLayout,
    closeTagPicker,
    setTagPickerSurfaceElement,
    handleOpenTagPickerFromFooter,
    handleOpenMobileTagPicker,
    handleTagMenuClick,
    runTagAction,
    handleTagMouseEnter,
    handleTagMouseLeave,
    handleTagFilterClick,
    handleTagRemoveClick,
  };
}

export type ResultCardTags = ReturnType<typeof createResultCardTags>;
