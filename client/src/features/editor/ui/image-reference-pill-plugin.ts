import type { Effect } from "effect";
import { LogicPlugin } from "@app/common/features/core/logic/logic-plugin";
import type { TaskState } from "@app/common/features/core/logic/logic";
import type { ImageUrlRuntimeConfig } from "@app/common/features/core/utils/runtime-config";
import type { ReferenceMouseEvent } from "./contexts";
import {
  emitScrollToReference,
  type ReferenceNavigation,
} from "./reference-navigation";

export interface ImageReferencePillState {
  hovered: boolean;
  imageSrc: string | undefined;
  isImageLoading: boolean;
  imageLoadFailed: boolean;
  retryScreenshotState: TaskState;
  retryScreenshotError: string | null;
}

export class ImageReferencePillPlugin extends LogicPlugin<
  object,
  ImageReferencePillState
> {
  stableCachedImageSrc: string | null = null;
  readonly inlineYoutubeIframeRef = {
    current: null as HTMLIFrameElement | null,
  };

  constructor(deps: object) {
    super({
      deps,
      initialState: {
        hovered: false,
        imageSrc: undefined,
        isImageLoading: true,
        imageLoadFailed: false,
        retryScreenshotState: "pristine",
        retryScreenshotError: null,
      },
    });
  }

  setHovered = (hovered: boolean) => this.setState({ hovered });
  setImageSrc = (imageSrc: string | undefined) => this.setState({ imageSrc });
  setImageLoading = (isImageLoading: boolean) =>
    this.setState({ isImageLoading });
  setImageLoadFailed = (imageLoadFailed: boolean) =>
    this.setState({ imageLoadFailed });

  setStableCachedImageSrc(value: string | null) {
    this.stableCachedImageSrc = value;
  }

  handleImageError = (cachedDataUrl: string | null): void => {
    const imageSrc = this.state.imageSrc;
    if (cachedDataUrl && imageSrc !== cachedDataUrl) {
      this.setImageSrc(cachedDataUrl);
      this.setImageLoadFailed(false);
    } else if (
      this.stableCachedImageSrc &&
      imageSrc !== this.stableCachedImageSrc
    ) {
      this.setImageSrc(this.stableCachedImageSrc);
      this.setImageLoadFailed(false);
      this.setImageLoading(false);
    } else {
      this.setImageLoadFailed(true);
      this.setImageLoading(false);
    }
  };

  handleImageLoad = (): void => {
    const imageSrc = this.state.imageSrc;
    if (imageSrc?.startsWith("data:")) {
      this.setStableCachedImageSrc(imageSrc);
    }
    this.setImageLoadFailed(false);
    this.setImageLoading(false);
  };

  scrollToImageSelector = (
    event: ReferenceMouseEvent,
    params: {
      canScrollToImageSelector: boolean;
      contentId: string | null | undefined;
      navigation: ReferenceNavigation;
      runtimeConfig: ImageUrlRuntimeConfig;
    },
  ): void => {
    if (!params.canScrollToImageSelector || !params.contentId) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    emitScrollToReference({
      globalLogic: params.navigation,
      runtimeConfig: params.runtimeConfig,
      contentId: params.contentId,
    });
  };

  syncImage(params: {
    cachedDataUrl: string | null;
    primaryUrl: string | null;
    primaryImageStatus: "idle" | "loading" | "ready" | "unavailable";
    resolvedPrimaryImageSrc?: string;
  }) {
    if (params.cachedDataUrl) {
      this.stableCachedImageSrc = params.cachedDataUrl;
      this.setState({
        imageSrc: params.cachedDataUrl,
        imageLoadFailed: false,
        isImageLoading: false,
      });
      return;
    }

    const stable = this.stableCachedImageSrc;
    if (!params.primaryUrl) {
      this.setState({
        imageSrc: stable ?? undefined,
        imageLoadFailed: !stable,
        isImageLoading: false,
      });
      return;
    }

    if (
      params.primaryImageStatus === "idle" ||
      params.primaryImageStatus === "loading"
    ) {
      this.setState({
        imageSrc: stable ?? undefined,
        imageLoadFailed: false,
        isImageLoading: !stable,
      });
      return;
    }

    if (params.resolvedPrimaryImageSrc) {
      this.setState({
        imageSrc: params.resolvedPrimaryImageSrc,
        imageLoadFailed: false,
        isImageLoading: !stable,
      });
      return;
    }

    this.setState({
      imageSrc: stable ?? undefined,
      imageLoadFailed: params.primaryImageStatus === "unavailable" && !stable,
      isImageLoading: params.primaryImageStatus !== "unavailable" && !stable,
    });
  }

  handleResolvedImageChange = (params: {
    sourceUrl: string | null;
    cachedDataUrl: string | null;
    status: "idle" | "loading" | "ready" | "unavailable";
    resolvedSrc?: string;
    missingSourceIsError: boolean;
  }): void => {
    this.syncImage({
      cachedDataUrl: params.cachedDataUrl,
      primaryUrl: params.sourceUrl,
      primaryImageStatus: params.status,
      resolvedPrimaryImageSrc: params.resolvedSrc,
    });
    if (!params.sourceUrl && !params.cachedDataUrl) {
      this.setState({ imageLoadFailed: params.missingSourceIsError });
    }
  };

  runScreenshotRetry = (action: () => Effect.Effect<void, unknown>) =>
    this.executeTask("retryScreenshot", action);
}
