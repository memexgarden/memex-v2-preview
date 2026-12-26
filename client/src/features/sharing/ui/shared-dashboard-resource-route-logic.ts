import { buildSharedAskPath } from "@app/common/features/core/utils/content/shared-link-url";
import { Effect } from "effect";
import { LatestRequest } from "@app/common/features/cancellation/utils/latest-request";
import { runTask } from "@app/common/features/core/logic/logic-task";
import { cacheRead } from "@/features/core/utils/cache-read";
import { Logic } from "@app/common/features/core/logic/logic";
import type { OptionsContextType } from "@/features/core/live/options-script/types";

type SharedDashboardResourceRouteLogicInputs = {
  sharedResourceId: string;
  locationSearch: string;
  search: OptionsContextType["bgModules"]["search"];
};

export class SharedDashboardResourceRouteLogic extends Logic<
  { initialInputs: SharedDashboardResourceRouteLogicInputs },
  { redirectPath: string | null; shouldRenderSharedPage: boolean }
> {
  private readonly resourceRequest = new LatestRequest(() => this.signal);

  constructor(deps: {
    initialInputs: SharedDashboardResourceRouteLogicInputs;
  }) {
    super({
      deps,
      initialState: { redirectPath: null, shouldRenderSharedPage: false },
    });
  }

  protected async onInitialize(): Promise<void> {
    this.loadResource();
  }

  protected onInputsChange(
    previous: SharedDashboardResourceRouteLogicInputs,
  ): void {
    const inputs = this.currentInputs;
    if (
      previous.sharedResourceId !== inputs.sharedResourceId ||
      previous.locationSearch !== inputs.locationSearch ||
      previous.search !== inputs.search
    ) {
      this.loadResource();
    }
  }

  private loadResource(): void {
    const request = this.resourceRequest.start();
    const { sharedResourceId, locationSearch, search } = this.currentInputs;
    this.setState({ redirectPath: null, shouldRenderSharedPage: false });
    void runTask({
      name: "sharedResource",
      deps: this.deps,
      signal: request,
      task: () =>
        cacheRead(() => search.getSharedResource({ sharedResourceId })).pipe(
          Effect.map((resource) => {
            if (request.aborted) return;
            const thread =
              resource.resourceType === "library_entry" &&
              resource.contentType === "chatThread"
                ? resource.entities.find(
                    (entity) => entity.type === "chatThread",
                  )
                : undefined;
            this.setState(
              thread
                ? {
                    redirectPath: buildDashboardContentRedirectPath(
                      locationSearch,
                      thread.id,
                    ),
                  }
                : { shouldRenderSharedPage: true },
            );
          }),
        ),
    }).then((outcome) => {
      if (request.aborted) return;
      // The shared page reads the resource again and shows the failure.
      if (outcome.kind === "error" || outcome.kind === "defect") {
        this.setState({ shouldRenderSharedPage: true });
      }
    });
  }
}

function buildDashboardContentRedirectPath(search: string, contentId: string) {
  const params = new URLSearchParams(search);
  params.delete("sharedResourceId");
  params.set("content_id", contentId);
  params.set("threadId", contentId);
  const queryString = params.toString();
  return `${buildSharedAskPath({ threadContentEntityId: contentId })}${queryString ? `?${queryString}` : ""}`;
}
