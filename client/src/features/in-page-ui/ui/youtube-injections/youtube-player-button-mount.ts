import { isYoutubeVideoEntityType } from "../../utils/youtube-injection-surface";
import {
  PLAYER_BUTTON_CONTAINER_ID,
  PLAYER_BUTTON_WRAPPER_ID,
} from "./constants";
import type { YoutubeInjectionPage } from "./youtube-injection-page";
import type { YouTubeInjectionCore } from "./youtube-injection-types";

/** Places the Memex button in the controls of the desktop YouTube player. */
export function createYoutubePlayerButtonMount(
  ctx: Pick<YouTubeInjectionCore, "deps" | "getState" | "setState"> & {
    page: Pick<
      YoutubeInjectionPage,
      | "getCurrentContentEntity"
      | "getDocument"
      | "isLandingDemoPage"
      | "isViewerEmbedPage"
    >;
    hasVideoPlayer: () => boolean;
  },
) {
  const { page } = ctx;

  const getContainers = () =>
    Array.from(
      page
        .getDocument()
        .querySelectorAll<HTMLElement>(`#${PLAYER_BUTTON_CONTAINER_ID}`),
    );

  const getWrappers = () =>
    Array.from(
      page
        .getDocument()
        .querySelectorAll<HTMLElement>(`#${PLAYER_BUTTON_WRAPPER_ID}`),
    );

  const getReusableContainer = (leftControls: HTMLElement) => {
    const containers = getContainers();
    const { playerButtonMountPoint } = ctx.getState();
    if (playerButtonMountPoint instanceof HTMLElement) {
      return playerButtonMountPoint;
    }

    return (
      containers.find(
        (container) => container.closest(".ytp-left-controls") === leftControls,
      ) ??
      containers.find((container) => page.getDocument().contains(container)) ??
      null
    );
  };

  const ensureWrapper = (container: HTMLElement, leftControls: HTMLElement) => {
    let wrapper =
      container.parentElement?.id === PLAYER_BUTTON_WRAPPER_ID
        ? container.parentElement
        : null;

    if (!wrapper) {
      wrapper = page.getDocument().createElement("div");
      wrapper.id = PLAYER_BUTTON_WRAPPER_ID;
    }

    wrapper.className = "ytp-chapter-container";
    wrapper.style.paddingTop = "0";

    if (container.parentElement !== wrapper) {
      wrapper.appendChild(container);
    }
    if (wrapper.parentElement !== leftControls) {
      leftControls.appendChild(wrapper);
    }

    return wrapper;
  };

  const isReady = () => {
    const globalState = ctx.deps.globalLogic.state;

    return (
      globalState.loadState === "success" &&
      (page.isLandingDemoPage() ||
        page.isViewerEmbedPage() ||
        ctx.hasVideoPlayer() ||
        globalState.csLoadState === "success") &&
      (isYoutubeVideoEntityType(page.getCurrentContentEntity()?.type) ||
        ctx.hasVideoPlayer() ||
        page.isLandingDemoPage() ||
        page.isViewerEmbedPage())
    );
  };

  const remove = () => {
    for (const wrapper of getWrappers()) {
      wrapper.remove();
    }

    for (const container of getContainers()) {
      if (container.isConnected) {
        container.remove();
      }
    }

    if (ctx.getState().playerButtonMountPoint != null) {
      ctx.setState({
        playerButtonMountPoint: null,
      });
    }
  };

  const check = () => {
    if (!isReady()) {
      remove();
      return;
    }

    const leftControls = page
      .getDocument()
      .querySelector<HTMLElement>(".ytp-left-controls");
    if (!leftControls) {
      return;
    }

    let container = getReusableContainer(leftControls);
    if (!container) {
      container = page.getDocument().createElement("div");
      container.id = PLAYER_BUTTON_CONTAINER_ID;
    }

    container.classList.add("ytp-time-wrapper");
    container.style.display = "inline-flex";
    container.style.alignItems = "center";

    const wrapper = ensureWrapper(container, leftControls);
    for (const candidate of getContainers()) {
      if (candidate !== container) {
        candidate.remove();
      }
    }
    for (const candidate of getWrappers()) {
      if (candidate !== wrapper) {
        candidate.remove();
      }
    }

    if (ctx.getState().playerButtonMountPoint !== container) {
      ctx.setState({
        playerButtonMountPoint: container,
      });
    }
  };

  return { check, remove };
}
