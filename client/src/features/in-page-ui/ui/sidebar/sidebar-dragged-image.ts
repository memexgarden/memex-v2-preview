import { Effect } from "effect";
import { getImageUrlFromDragEvent } from "../../utils/dragged-image-url";
import {
  hasImageSaveRemoteInterface,
  type SidebarLogicDependencies,
  type SidebarLogicState,
} from "./logic-state";

type DraggedImageState = Pick<
  SidebarLogicState,
  "draggedImageUrl" | "isDraggedImageOverDropZone"
>;

export type SidebarDraggedImageDeps = {
  getState: () => DraggedImageState;
  setState: (patch: Partial<DraggedImageState>) => void;
};

function followDraggedImage(deps: SidebarDraggedImageDeps, event: DragEvent) {
  const imageUrl = getImageUrlFromDragEvent(event);
  if (!imageUrl) {
    clearDraggedImage(deps);
    return;
  }

  deps.setState({
    draggedImageUrl: imageUrl,
    isDraggedImageOverDropZone: false,
  });
}

/** Keeps the page image that a drag carries, for a drop on the sidebar. */
export function listenToDraggedImages(
  deps: SidebarDraggedImageDeps,
): () => void {
  const onDragStart = (event: DragEvent) => followDraggedImage(deps, event);
  const onDragEnd = () => clearDraggedImage(deps);
  document.addEventListener("dragstart", onDragStart, true);
  document.addEventListener("dragend", onDragEnd, true);
  return () => {
    document.removeEventListener("dragstart", onDragStart, true);
    document.removeEventListener("dragend", onDragEnd, true);
  };
}

export function clearDraggedImage(deps: SidebarDraggedImageDeps) {
  const state = deps.getState();
  if (state.draggedImageUrl == null && !state.isDraggedImageOverDropZone) {
    return;
  }

  deps.setState({
    draggedImageUrl: undefined,
    isDraggedImageOverDropZone: false,
  });
}

export function setDraggedImageDropZoneOver(
  deps: SidebarDraggedImageDeps,
  isOver: boolean,
) {
  if (deps.getState().isDraggedImageOverDropZone === isOver) {
    return;
  }

  deps.setState({ isDraggedImageOverDropZone: isOver });
}

/** Saves the dropped image, or the fallback image, to the library. */
export function saveDraggedImage(
  deps: SidebarDraggedImageDeps & {
    globalLogic: Pick<
      SidebarLogicDependencies["globalLogic"],
      "remoteInterface"
    >;
  },
  fallbackImageUrl?: string | null,
): Effect.Effect<void, unknown> {
  return Effect.gen(function* () {
    const imageUrl = deps.getState().draggedImageUrl ?? fallbackImageUrl;
    clearDraggedImage(deps);

    if (!imageUrl) {
      return;
    }

    const { remoteInterface } = deps.globalLogic;
    if (!hasImageSaveRemoteInterface(remoteInterface)) {
      return yield* Effect.fail(
        new Error("Image save is not available in this UI runtime"),
      );
    }

    yield* Effect.tryPromise({
      try: () => remoteInterface.contextMenu.saveImage({ imageUrl }),
      catch: (error) => error,
    });
  });
}
