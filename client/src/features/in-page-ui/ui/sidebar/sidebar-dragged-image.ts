import { getImageUrlFromDragEvent } from "./dragged-image-url";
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

/** Keeps the page image that a drag carries, for a drop on the sidebar. */
export function followDraggedImage(
  deps: SidebarDraggedImageDeps,
  event: DragEvent,
) {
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
export async function saveDraggedImage(
  deps: SidebarDraggedImageDeps & {
    globalLogic: Pick<
      SidebarLogicDependencies["globalLogic"],
      "remoteInterface"
    >;
  },
  fallbackImageUrl?: string | null,
) {
  const imageUrl = deps.getState().draggedImageUrl ?? fallbackImageUrl;
  clearDraggedImage(deps);

  if (!imageUrl) {
    return;
  }

  const { remoteInterface } = deps.globalLogic;
  if (!hasImageSaveRemoteInterface(remoteInterface)) {
    throw new Error("Image save is not available in this UI runtime");
  }

  await remoteInterface.contextMenu.saveImage({
    imageUrl,
  });
}
