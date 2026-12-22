import type { ContentScriptRemoteInterface } from "@/features/core/live/content-script/types";

export function createSelectionContextMenus(
  contextMenus: typeof chrome.contextMenus,
): void {
  contextMenus.removeAll(() => {
    contextMenus.create({
      id: "memex-add-highlight",
      title: "Add highlight",
      contexts: ["selection"],
    });

    contextMenus.create({
      id: "memex-add-note",
      title: "Add Note",
      contexts: ["selection"],
    });

    contextMenus.create({
      id: "memex-ask-ai",
      title: "Ask AI",
      contexts: ["selection"],
    });

    contextMenus.create({
      id: "memex-save-image",
      title: "Save Image",
      contexts: ["image", "selection"],
    });
  });
}

/** Sends a click on one of the menus above to the content script of the tab. */
export function runContextMenuAction({
  info,
  contextMenu,
}: {
  info: Pick<chrome.contextMenus.OnClickData, "menuItemId" | "srcUrl">;
  contextMenu: ContentScriptRemoteInterface["contextMenu"];
}): void {
  if (info.menuItemId === "memex-add-highlight") {
    contextMenu.addHighlight();
  } else if (info.menuItemId === "memex-add-note") {
    contextMenu.addNote();
  } else if (info.menuItemId === "memex-ask-ai") {
    contextMenu.askAI();
  } else if (info.menuItemId === "memex-save-image") {
    if (info.srcUrl) {
      contextMenu.saveImage({ imageUrl: info.srcUrl });
    }
  }
}
