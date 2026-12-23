import { Logic, type TaskState } from "@app/common/features/core/logic/logic";
import { expect, it, onTestFinished } from "vitest";
import { setupSharedReadApp } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import {
  createSearchShareLinks,
  type SearchShareLinksContext,
} from "./search-share-links";

type ShareLinksState = {
  sharedLinks: unknown[];
  sharedLinksLoadState: TaskState;
  sharedLinksLoadError: string | null;
  visitedSharedLinks: unknown[];
  visitedSharedLinksLoadState: TaskState;
  visitedSharedLinksLoadError: string | null;
};

/** The share link part of the search page. It leaves out the search itself. */
class ShareLinksHost extends Logic<object, ShareLinksState> {
  readonly links: ReturnType<typeof createSearchShareLinks>;

  constructor(deps: object) {
    super({
      deps,
      initialState: {
        sharedLinks: [],
        sharedLinksLoadState: "pristine",
        sharedLinksLoadError: null,
        visitedSharedLinks: [],
        visitedSharedLinksLoadState: "pristine",
        visitedSharedLinksLoadError: null,
      },
    });
    this.links = createSearchShareLinks({
      deps,
      executeTask: (...task: Parameters<ShareLinksHost["executeTask"]>) =>
        this.executeTask(...task),
      getInputs: () => ({ globalState: { hasAuthSession: true } }),
      getSignal: () => this.signal,
      getState: () => this.state,
      setState: (next: Partial<ShareLinksState>) => this.setState(next),
      plugins: {},
    } as unknown as SearchShareLinksContext);
  }
}

it.each([
  {
    name: "shared search links",
    cloudFunction: "list-shared-search-links",
    load: "loadSharedSearchLinks",
    links: "sharedLinks",
    loadState: "sharedLinksLoadState",
  },
  {
    name: "visited shared links",
    cloudFunction: "list-visited-shared-search-links",
    load: "loadVisitedSharedSearchLinks",
    links: "visitedSharedLinks",
    loadState: "visitedSharedLinksLoadState",
  },
] as const)(
  "reads the $name again when the account changes during the read",
  async (example) => {
    const app = await setupSharedReadApp();
    const { cloud, globalLogic, bgModules } = app;
    const host = new ShareLinksHost({
      globalLogic,
      bgModules,
      services: app.uiServices,
    });
    await host.initialize();
    onTestFinished(() => host.cleanup());
    const started = Promise.withResolvers<void>();
    const answer = Promise.withResolvers<unknown>();
    cloud.setMockResponse(example.cloudFunction, async () => {
      started.resolve();
      return answer.promise;
    });
    const load = host.links[example.load]();
    await started.promise;
    await app.switchTo(app.second);
    globalLogic.acceptAuthenticatedUser(app.secondUser);
    const current = [{ sharedResourceId: "second-account" }];
    cloud.setMockResponse(example.cloudFunction, { links: current });
    answer.resolve({ links: [{ sharedResourceId: "first-account" }] });
    await load;
    expect(host.state[example.links]).toEqual(current);
    expect(host.state[example.loadState]).toBe("success");
  },
);
