import type { CommonAppDependencies } from "@/features/core/live/setup/types";
import type { SearchBackgroundRemoteInterface } from "../logic/types";

type ViewRequests = Pick<
  SearchBackgroundRemoteInterface,
  | "createView"
  | "updateView"
  | "deleteView"
  | "getView"
  | "joinView"
  | "listViews"
  | "shareView"
  | "deleteSharedViewLink"
>;

/** Requests of the search module for saved and shared views. */
export const createViewRequests = (deps: {
  services: Pick<CommonAppDependencies["services"], "auth" | "cloudFunctions">;
  storage: Pick<CommonAppDependencies["storage"], "views">;
}): ViewRequests => ({
  createView: async (params) => {
    const user = await deps.services.auth.getCurrentUser();
    if (!user) {
      throw new Error("User is not authenticated");
    }
    return deps.storage.views.createView(user.uid, params);
  },
  updateView: async (params) => {
    const user = await deps.services.auth.getCurrentUser();
    if (!user) {
      throw new Error("User is not authenticated");
    }
    return deps.storage.views.updateView(user.uid, params);
  },
  deleteView: async (params) => {
    const user = await deps.services.auth.getCurrentUser();
    if (!user) {
      throw new Error("User is not authenticated");
    }
    return deps.storage.views.deleteView(user.uid, params);
  },
  getView: async (params) =>
    deps.services.cloudFunctions.callFunction("get-view", params, {
      skipJwtCheck: true,
    }),
  joinView: async (params) =>
    deps.services.cloudFunctions.callFunction("join-view", params),
  listViews: async (params) => {
    void params;
    const user = await deps.services.auth.getCurrentUser();
    if (!user) {
      return { views: [], tagEntities: [] };
    }
    return deps.storage.views.listViews(user.uid);
  },
  shareView: async (params) =>
    deps.services.cloudFunctions.callFunction("share-view", params),
  deleteSharedViewLink: async (params) =>
    deps.services.cloudFunctions.callFunction(
      "delete-shared-view-link",
      params,
    ),
});
