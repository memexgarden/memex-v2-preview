import { Cause, Effect, Exit } from "effect";
import {
  CHAPTER_SUMMARIZE_CONTAINER_ID,
  MOBILE_SPEED_CONTROL_CONTAINER_ID,
  PLAYER_BUTTON_CONTAINER_ID,
  PLAYER_BUTTON_WRAPPER_ID,
  REACT_ROOTS,
} from "./constants";

const MAIN_ROOT_SELECTOR = "#" + REACT_ROOTS.youtubeInterface;
const SPEED_ANCHOR_SELECTOR = "#" + MOBILE_SPEED_CONTROL_CONTAINER_ID;
const MOUNT_CHECK_DEBOUNCE_MS = 200;

function isInjectedNode(node: Node) {
  if (!(node instanceof HTMLElement)) {
    return true;
  }
  return (
    node.id === REACT_ROOTS.youtubeInterface ||
    node.id === MOBILE_SPEED_CONTROL_CONTAINER_ID ||
    node.id === PLAYER_BUTTON_CONTAINER_ID ||
    node.id === PLAYER_BUTTON_WRAPPER_ID ||
    node.id === CHAPTER_SUMMARIZE_CONTAINER_ID ||
    node.closest?.(MAIN_ROOT_SELECTOR) ||
    node.closest?.(SPEED_ANCHOR_SELECTOR)
  );
}

/**
 * Tells if the page changed outside the injected UI, so that the mount points
 * need a check. A removal of a main mount point that the injection made
 * itself uses up one of its counted removals.
 */
function shouldCheckMountPoints(
  mutations: MutationRecord[],
  consumeInternalRemoval: (container: HTMLElement) => boolean,
) {
  for (const mutation of mutations) {
    if (
      mutation.target instanceof HTMLElement &&
      (mutation.target.closest(MAIN_ROOT_SELECTOR) ||
        mutation.target.closest(SPEED_ANCHOR_SELECTOR))
    ) {
      continue;
    }

    if (mutation.type === "childList") {
      const didRemoveMainMountPoint = Array.from(mutation.removedNodes).some(
        (node) => {
          if (
            !(node instanceof HTMLElement) ||
            node.id !== REACT_ROOTS.youtubeInterface
          ) {
            return false;
          }

          return !consumeInternalRemoval(node);
        },
      );
      if (didRemoveMainMountPoint) {
        return true;
      }

      const didRemoveMobileSpeedControlAnchor = Array.from(
        mutation.removedNodes,
      ).some(
        (node) =>
          node instanceof HTMLElement &&
          node.id === MOBILE_SPEED_CONTROL_CONTAINER_ID,
      );
      if (didRemoveMobileSpeedControlAnchor) {
        return true;
      }

      const isOurRemoval = Array.from(mutation.removedNodes).every(
        isInjectedNode,
      );
      if (mutation.removedNodes.length > 0 && !isOurRemoval) {
        return true;
      }
      if (
        mutation.addedNodes.length > 0 &&
        !Array.from(mutation.addedNodes).every(isInjectedNode)
      ) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Watches the page for changes that can remove or move the injected mount
 * points, and asks for a check 200 ms after the last change.
 */
export function createYoutubeMountObserver(ctx: {
  getDocument: () => Document;
  consumeInternalRemoval: (container: HTMLElement) => boolean;
  isCurrentGeneration: (generation: number) => boolean;
  onPageChange: (generation: number) => void;
}) {
  let observer: MutationObserver | null = null;
  let cancelPendingCheck: (() => void) | null = null;
  let pendingCheckId = 0;

  const cancelDebounce = () => {
    pendingCheckId += 1;
    cancelPendingCheck?.();
    cancelPendingCheck = null;
  };

  const disconnect = () => {
    cancelDebounce();
    if (observer) {
      observer.disconnect();
      observer = null;
    }
  };

  const start = (generation: number) => {
    disconnect();

    const scheduleCheck = () => {
      cancelDebounce();
      const checkId = pendingCheckId;
      cancelPendingCheck = Effect.runCallback(
        Effect.sleep(MOUNT_CHECK_DEBOUNCE_MS),
        {
          onExit(exit) {
            if (pendingCheckId === checkId) {
              cancelPendingCheck = null;
            }
            if (!Exit.isSuccess(exit)) {
              if (!Cause.hasInterruptsOnly(exit.cause)) {
                throw Cause.squash(exit.cause);
              }
              return;
            }
            if (observer !== created || !ctx.isCurrentGeneration(generation)) {
              return;
            }
            ctx.onPageChange(generation);
          },
        },
      );
    };

    const created = new MutationObserver((mutations) => {
      if (shouldCheckMountPoints(mutations, ctx.consumeInternalRemoval)) {
        scheduleCheck();
      }
    });
    observer = created;
    created.observe(ctx.getDocument().body, {
      childList: true,
      subtree: true,
    });
  };

  return { start, disconnect };
}
