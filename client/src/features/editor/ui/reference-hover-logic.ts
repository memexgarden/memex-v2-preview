import { Logic } from "@app/common/features/core/logic/logic";
import type { ImageUrlRuntimeConfig } from "@app/common/features/core/utils/runtime-config";
import type { ReferenceMouseEvent } from "./contexts";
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
