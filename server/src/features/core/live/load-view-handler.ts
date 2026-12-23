type ViewFunctionName =
  | "create-view"
  | "update-view"
  | "delete-view"
  | "get-view"
  | "join-view"
  | "list-views"
  | "share-view"
  | "delete-shared-view-link"
  | "execute-view-search"
  | "add-content-to-view"
  | "remove-content-from-view";

/** The handlers of the view functions, loaded when one is called. */
export async function loadViewHandler(name: ViewFunctionName) {
  switch (name) {
    case "create-view": {
      const module = await import("../../views/handlers/index.js");
      return module.createView;
    }
    case "update-view": {
      const module = await import("../../views/handlers/index.js");
      return module.updateView;
    }
    case "delete-view": {
      const module = await import("../../views/handlers/index.js");
      return module.deleteView;
    }
    case "get-view": {
      const module = await import("../../views/handlers/index.js");
      return module.getView;
    }
    case "join-view": {
      const module = await import("../../views/handlers/index.js");
      return module.joinView;
    }
    case "list-views": {
      const module = await import("../../views/handlers/index.js");
      return module.listViews;
    }
    case "share-view": {
      const module = await import("../../views/handlers/index.js");
      return module.shareView;
    }
    case "delete-shared-view-link": {
      const module = await import("../../views/handlers/index.js");
      return module.deleteSharedViewLink;
    }
    case "execute-view-search": {
      const module = await import("../../views/handlers/index.js");
      return module.executeViewSearch;
    }
    case "add-content-to-view": {
      const module = await import("../../views/handlers/index.js");
      return module.addContentToView;
    }
    case "remove-content-from-view": {
      const module = await import("../../views/handlers/index.js");
      return module.removeContentFromView;
    }
  }
}
