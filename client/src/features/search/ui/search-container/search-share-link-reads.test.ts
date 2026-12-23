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
  readonly showLinks = (next: Partial<ShareLinksState>) => this.setState(next);

  constructor(
    deps: Pick<SearchShareLinksContext["deps"], "globalLogic"> & object,
  ) {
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
      getInputs: () => ({ globalState: deps.globalLogic.state }),
      getSignal: () => this.signal,
      getState: () => this.state,
      setState: (next: Partial<ShareLinksState>) => this.setState(next),
      plugins: {},
    } as unknown as SearchShareLinksContext);
  }
}

const reads = [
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
] as const;

/** Starts the read with the first account and holds its answer. */
async function startRead(example: (typeof reads)[number]) {
  const app = await setupSharedReadApp();
  const { cloud, globalLogic, bgModules } = app;
  // The global load starts the listener for account changes.
  await globalLogic.refreshGlobalState();
  expect(globalLogic.state.user?.id).toBe(app.firstUser.id);
  const deps = { globalLogic, bgModules, services: app.uiServices };
  const host = new ShareLinksHost(deps);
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
  return { ...app, host, load, answer };
}

it.each(reads)(
  "reads the $name again when the account changes during the read",
  async (example) => {
    const { host, load, answer, cloud, globalLogic, ...app } =
      await startRead(example);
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

it.each(reads)(
  "shows no $name and no error when the user signs out during the read",
  async (example) => {
    const { host, load, answer, cloud, globalLogic, modules, services } =
      await startRead(example);
    globalLogic.setVisitedSharedLinks([
      { sharedResourceId: "first-account" } as never,
    ]);
    host.showLinks({
      [example.links]: [{ sharedResourceId: "first-account" }],
    });
    cloud.setMockResponse(example.cloudFunction, async () => {
      throw new Error("User is not authenticated");
    });
    services.auth.signOut = async () => {
      services.auth.getCurrentUser = async () => null;
      services.auth.getCurrentSession = async () => null;
    };
    await modules.auth.signOut();
    modules.auth.events.emitDetached({
      type: "authStateChanged",
      user: null,
      hasAuthSession: false,
    });
    await expect
      .poll(() => globalLogic.state)
      .toMatchObject({
        user: null,
        hasAuthSession: false,
        loadState: "success",
      });
    answer.resolve({ links: [{ sharedResourceId: "first-account" }] });
    await load;
    expect(host.state[example.links]).toEqual([]);
    expect(host.state[example.loadState]).toBe("success");
    if (example.links === "visitedSharedLinks") {
      expect(globalLogic.state.visitedSharedLinks).toEqual([]);
    }
  },
);
