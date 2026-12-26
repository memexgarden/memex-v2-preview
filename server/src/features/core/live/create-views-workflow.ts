import { normalizeInviteEmails } from "~/features/sharing/utils/sharing-utils";
import type { ViewReadAccessLogic } from "~/features/views/logic/view-read-access-logic";
import { ViewsLogic } from "~/features/views/logic/views-logic";
import type { ViewsWorkflow } from "~/features/views/types";
import type { BackendLogicDeps, BackendLogicProps } from "../handlers/types";
import type { SearchWorkflow } from "../handlers/search-workflow-types";
import { PUBLIC_SHARED_RESOURCE_CONTRIBUTE_GRANT_ROLE } from "../../sharing/types";

export function createViewsWorkflow({
  db,
  storage,
  services,
  viewReadAccess,
  resolveViewExpressionContentEntityIds,
}: Pick<BackendLogicDeps, "db"> &
  BackendLogicProps<
    "searchQdrant" | "sharing" | "user" | "views",
    "crypto" | "backendSentry"
  > & {
    viewReadAccess: Pick<ViewReadAccessLogic, "resolveViewAccessById">;
    resolveViewExpressionContentEntityIds: SearchWorkflow["resolveViewExpressionContentEntityIds"];
  }): ViewsWorkflow {
  const views = new ViewsLogic({
    db,
    services,
    storage,
    resolveViewAccessById:
      viewReadAccess.resolveViewAccessById.bind(viewReadAccess),
    searchWorkflow: { resolveViewExpressionContentEntityIds },
    sharingRuntimeWorkflow: {
      normalizeInviteEmails,
      publicSharedResourceContributeGrantRole:
        PUBLIC_SHARED_RESOURCE_CONTRIBUTE_GRANT_ROLE,
    },
  });

  return {
    addContentToView: views.addContentToView.bind(views),
    createView: views.createView.bind(views),
    deleteSharedViewLink: views.deleteSharedViewLink.bind(views),
    deleteView: views.deleteView.bind(views),
    executeViewSearch: (input, context) =>
      views.executeViewSearch(input, {
        userId: context.userId,
        search: (searchInput, userId) =>
          context.searchWorkflow.searchContentApi(searchInput, {
            ...context,
            userId,
          }),
      }),
    getView: views.getView.bind(views),
    joinView: views.joinView.bind(views),
    listViews: views.listViews.bind(views),
    removeContentFromView: views.removeContentFromView.bind(views),
    shareView: (input, context) =>
      views.shareView(input, context.userId, (params) =>
        context.sharingRuntimeWorkflow.sendSharedResourceInvites({
          ...params,
          deps: context,
        }),
      ),
    updateView: views.updateView.bind(views),
  };
}
