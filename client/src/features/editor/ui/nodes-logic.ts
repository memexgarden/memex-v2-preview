import { Logic } from "@app/common/features/core/logic/logic";
import type {
  SelectorEntity,
  TagEntity,
} from "@app/common/features/page-interactions/types";
import type { ImageUrlRuntimeConfig } from "@app/common/services/runtime-config";
import type { MemexEditorContextValue, ReferenceMouseEvent } from "./contexts";
import { ImageReferencePillPlugin } from "./image-reference-pill-plugin";
import {
  ReferencePopoutPlugin,
  type ReferencePopoutDeps,
} from "./reference-popout-plugin";
import {
  emitScrollToReference,
  type ReferenceNavigation,
} from "./reference-navigation";

export class ReferenceHoverLogic extends Logic<object, { hovered: boolean }> {
  readonly iconRef = { current: null as HTMLDivElement | null };
  constructor(deps: object) {
    super({ deps, initialState: { hovered: false } });
  }

  setHovered = (hovered: boolean) => this.setState({ hovered });

  scrollToReferenceFromEvent = (
    event: ReferenceMouseEvent,
    params: {
      contentId: string | null;
      navigation: ReferenceNavigation;
      runtimeConfig: ImageUrlRuntimeConfig;
    },
  ): void => {
    event.preventDefault();
    event.stopPropagation();
    if (!params.contentId) {
      return;
    }
    emitScrollToReference({
      globalLogic: params.navigation,
      runtimeConfig: params.runtimeConfig,
      contentId: params.contentId,
    });
  };
}

export class ImageReferencePillLogic extends Logic<
  object,
  object,
  never,
  { image: ImageReferencePillPlugin }
> {
  constructor(deps: object) {
    super({
      deps,
      initialState: {},
      plugins: { image: (deps) => new ImageReferencePillPlugin(deps) },
    });
  }
}

export class ReferencePopoutLogic extends Logic<
  ReferencePopoutDeps,
  object,
  never,
  { popout: ReferencePopoutPlugin }
> {
  constructor(deps: ReferencePopoutDeps) {
    super({
      deps,
      initialState: {},
      plugins: { popout: (deps) => new ReferencePopoutPlugin(deps) },
    });
  }
}

export class AddContentTagReferenceLogic extends Logic<
  object,
  { hovered: boolean; selectedTagEntitiesById: Record<string, TagEntity> }
> {
  constructor(deps: object) {
    super({
      deps,
      initialState: { hovered: false, selectedTagEntitiesById: {} },
    });
  }

  setHovered = (hovered: boolean) => this.setState({ hovered });
  rememberTag = (tag: TagEntity) =>
    this.setState({
      selectedTagEntitiesById: {
        ...this.state.selectedTagEntitiesById,
        [tag.id]: tag,
      },
    });
}

export interface TextSelectorPillInputs {
  nodeAttrs: Record<string, unknown>;
  // oxlint-disable-next-line typescript/no-explicit-any
  resolvedData: any;
  resolvedType: string | null | undefined;
  selectorId: string | null | undefined;
  contentId: string | null | undefined;
  selector: SelectorEntity | null;
  selectorType: SelectorEntity["selector_type"] | undefined;
  onReferenceActivate: MemexEditorContextValue["onReferenceActivate"];
  navigation: ReferenceNavigation;
  runtimeConfig: ImageUrlRuntimeConfig;
}

export class TextSelectorPillLogic extends Logic<
  ReferencePopoutDeps & { initialInputs: TextSelectorPillInputs },
  object,
  never,
  { popout: ReferencePopoutPlugin }
> {
  constructor(
    deps: ReferencePopoutDeps & { initialInputs: TextSelectorPillInputs },
  ) {
    super({
      deps,
      initialState: {},
      plugins: { popout: (deps) => new ReferencePopoutPlugin(deps) },
    });
  }

  handleSmallMouseEnter = (): void => {
    if (this.currentInputs.selectorType === "text_chunk") {
      this.plugins.popout.clearScheduledClose();
      this.plugins.popout.openPopout();
    }
  };

  handleSmallMouseLeave = (): void => {
    if (
      this.currentInputs.selectorType === "text_chunk" &&
      !this.plugins.popout.state.isPopoutPinned
    ) {
      this.plugins.popout.scheduleClose();
    }
  };

  handleSmallPrimaryClick = (event: ReferenceMouseEvent): void => {
    event.stopPropagation();
    if (this.activateReference(event)) {
      return;
    }
    this.plugins.popout.clearScheduledClose();
    this.scrollToHighlight(event);
    if (this.currentInputs.selectorType === "text_chunk") {
      this.plugins.popout.setPopoutPinned(true);
      this.plugins.popout.openPopout();
    } else {
      this.plugins.popout.openPopout();
    }
  };

  handleBigPrimaryClick = (event: ReferenceMouseEvent): void => {
    event.stopPropagation();
    if (this.activateReference(event)) {
      return;
    }
    this.scrollToHighlight(event);
  };

  scrollToHighlight = (event: ReferenceMouseEvent): void => {
    const { selectorId, contentId, navigation, runtimeConfig } =
      this.currentInputs;
    event.stopPropagation();
    const targetId = selectorId ?? contentId;
    if (!targetId) return;
    emitScrollToReference({
      globalLogic: navigation,
      runtimeConfig,
      contentId: targetId,
    });
  };

  private activateReference(event: ReferenceMouseEvent): boolean {
    const {
      nodeAttrs,
      resolvedData,
      resolvedType,
      selectorId,
      contentId,
      selector,
      onReferenceActivate,
    } = this.currentInputs;
    const startTime = Number(
      (
        selector as {
          start_time?: unknown;
        } | null
      )?.start_time,
    );
    if (!Number.isFinite(startTime)) {
      return false;
    }
    const endTime = Number(
      (
        selector as {
          end_time?: unknown;
        } | null
      )?.end_time,
    );
    return (
      onReferenceActivate?.({
        event,
        contentId:
          typeof (selectorId ?? contentId) === "string"
            ? (selectorId ?? contentId)
            : null,
        targetContentId:
          typeof selector?.target_id === "string" ? selector.target_id : null,
        referenceType:
          typeof resolvedData?.referenceType === "string"
            ? resolvedData.referenceType
            : (resolvedType ?? null),
        startTime,
        endTime: Number.isFinite(endTime) ? endTime : undefined,
        attrs: {
          ...nodeAttrs,
          ...resolvedData,
        },
      }) === true
    );
  }
}
