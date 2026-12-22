import { Logic } from "@app/common/features/core/logic/logic";
import type { SelectorEntity } from "@app/common/features/page-interactions/types";
import type { ImageUrlRuntimeConfig } from "@app/common/features/core/utils/runtime-config";
import type { MemexEditorContextValue, ReferenceMouseEvent } from "./contexts";
import {
  ReferencePopoutPlugin,
  type ReferencePopoutDeps,
} from "./reference-popout-plugin";
import {
  emitScrollToReference,
  type ReferenceNavigation,
} from "./reference-navigation";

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
