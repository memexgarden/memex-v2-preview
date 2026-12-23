import { REACT_ROOTS, YOUTUBE_RUNTIME_VERSION_ATTRIBUTE } from "./constants";
import type { YoutubeInjectionPage } from "./youtube-injection-page";
import type { YouTubeInjectionCore } from "./youtube-injection-types";

export type YoutubeMainMount = ReturnType<typeof createYoutubeMainMount>;

/**
 * Finds, makes and places the main mount point of the YouTube injection. It
 * counts the main mount points that it removes itself, so that the mutation
 * observer can ignore those removals.
 */
export function createYoutubeMainMount(
  ctx: Pick<YouTubeInjectionCore, "getState" | "setState"> & {
    page: Pick<
      YoutubeInjectionPage,
      | "getDocument"
      | "getRuntimeVersion"
      | "getDesktopPlayerMountAnchor"
      | "isLandingDemoPage"
      | "isTutorialPage"
      | "isViewerEmbedPage"
      | "isYoutubePage"
    >;
  },
) {
  const internallyRemoved = new Map<HTMLElement, number>();

  const getCandidates = (): HTMLElement[] =>
    Array.from(
      ctx.page
        .getDocument()
        .querySelectorAll<HTMLElement>(`#${REACT_ROOTS.youtubeInterface}`),
    );

  const markInternalRemoval = (container: HTMLElement) => {
    internallyRemoved.set(
      container,
      (internallyRemoved.get(container) ?? 0) + 1,
    );
  };

  const consumeInternalRemoval = (container: HTMLElement) => {
    const removalCount = internallyRemoved.get(container) ?? 0;
    if (removalCount <= 0) {
      return false;
    }

    if (removalCount === 1) {
      internallyRemoved.delete(container);
    } else {
      internallyRemoved.set(container, removalCount - 1);
    }
    return true;
  };

  const removeDuplicates = (containerToKeep: HTMLElement) => {
    for (const candidate of getCandidates()) {
      if (candidate !== containerToKeep) {
        markInternalRemoval(candidate);
        candidate.remove();
      }
    }
  };

  const getExisting = () => {
    const candidates = getCandidates();
    const { mountPoint } = ctx.getState();

    if (
      mountPoint instanceof HTMLElement &&
      mountPoint.isConnected &&
      candidates.includes(mountPoint)
    ) {
      return mountPoint;
    }

    const currentRuntimeVersion = ctx.page.getRuntimeVersion();
    const matchingRuntimeCandidate = candidates.find(
      (candidate) =>
        candidate.getAttribute(YOUTUBE_RUNTIME_VERSION_ATTRIBUTE) ===
        currentRuntimeVersion,
    );
    if (matchingRuntimeCandidate) {
      return matchingRuntimeCandidate;
    }

    return candidates[0] ?? null;
  };

  const getReusable = (existingContainer: HTMLElement | null) => {
    if (!existingContainer) {
      return null;
    }

    const { mountPoint } = ctx.getState();
    if (
      mountPoint === existingContainer ||
      existingContainer.getAttribute(YOUTUBE_RUNTIME_VERSION_ATTRIBUTE) ===
        ctx.page.getRuntimeVersion()
    ) {
      if (mountPoint !== existingContainer) {
        existingContainer.replaceChildren();
      }
      removeDuplicates(existingContainer);
      return existingContainer;
    }

    return null;
  };

  /** Reuses the existing main mount point, or puts a new one in its place. */
  const getOrCreate = (existingContainer: HTMLElement | null) => {
    let container = getReusable(existingContainer);
    if (!container) {
      container = ctx.page.getDocument().createElement("div");
      container.id = REACT_ROOTS.youtubeInterface;
      if (existingContainer?.isConnected) {
        markInternalRemoval(existingContainer);
        existingContainer.replaceWith(container);
      }
    }
    container.setAttribute(
      YOUTUBE_RUNTIME_VERSION_ATTRIBUTE,
      ctx.page.getRuntimeVersion(),
    );
    return container;
  };

  const getDesktopTarget = () => {
    const { page } = ctx;
    const doc = page.getDocument();
    if (page.isViewerEmbedPage()) {
      const playerContainer = doc.querySelector("#player-container-id");
      return playerContainer
        ? { targetParent: playerContainer, insertMethod: "afterend" as const }
        : null;
    }
    const isLandingDemoPage = page.isLandingDemoPage();
    if (isLandingDemoPage || page.isTutorialPage()) {
      const iframe = doc.querySelector('iframe[src*="youtube.com/embed"]');
      if (!iframe || !iframe.parentElement) {
        return null;
      }
      return {
        targetParent: iframe.parentElement,
        insertMethod: isLandingDemoPage
          ? ("afterend" as const)
          : ("afterbegin" as const),
      };
    }
    if (page.isYoutubePage()) {
      const playerAnchor = page.getDesktopPlayerMountAnchor();
      return playerAnchor
        ? { targetParent: playerAnchor, insertMethod: "afterend" as const }
        : null;
    }
    return null;
  };

  /** Places the main mount point on a desktop page. */
  const checkDesktop = (existingContainer: HTMLElement | null) => {
    const target = getDesktopTarget();
    if (!target) {
      return;
    }
    const { targetParent, insertMethod } = target;

    const container = getOrCreate(existingContainer);
    const isTutorial = ctx.page.isTutorialPage();
    container.style.width = "100%";
    if (isTutorial) {
      container.style.height = "100%";
      container.style.position = "absolute";
      container.style.inset = "0";
      container.style.zIndex = "1";
      if (targetParent instanceof HTMLElement) {
        targetParent.style.position = "relative";
      }
    } else {
      container.style.removeProperty("height");
      container.style.removeProperty("position");
      container.style.removeProperty("inset");
      container.style.removeProperty("z-index");
    }

    const isCorrectPosition =
      ctx.page.getDocument().contains(container) &&
      (insertMethod === "afterbegin"
        ? container.parentElement === targetParent
        : container.parentElement === targetParent.parentElement &&
          targetParent.nextElementSibling === container);

    if (!isCorrectPosition) {
      if (container.isConnected) {
        markInternalRemoval(container);
      }
      targetParent.insertAdjacentElement(insertMethod, container);
    }
    removeDuplicates(container);

    if (ctx.getState().mountPoint !== container) {
      ctx.setState({ mountPoint: container });
    }
  };

  return {
    getCandidates,
    getExisting,
    getOrCreate,
    markInternalRemoval,
    consumeInternalRemoval,
    removeDuplicates,
    checkDesktop,
  };
}
