import { expect, it, onTestFinished, vi } from "vitest";
import { ChatGptComposerBackgroundLogic } from "@/features/chatgpt-composer/logic/chat-gpt-composer-background-logic";
import { AuthBackgroundLogic } from "@/features/auth/logic/auth-background-logic";
import { holdCloudCalls } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { setupSearchApp, startWithResults } from "./test-search-app";
import { ids } from "./test-search-logic";

type App = Awaited<ReturnType<typeof startWithResults>>;

const failure = () => new Error("Server unavailable");

const shown = (message: string) => [
  { type: "showError", errorCategory: "red", message },
];

const signInSecondUser = async (
  app: Awaited<ReturnType<typeof setupSearchApp>>,
) => {
  await app.switchTo(app.second);
  app.globalLogic.acceptAuthenticatedUser(app.secondUser);
};

it("shows and reports a shared link that fails after the page closes one time", async () => {
  const { logic, cloud, reportsOf, shownErrors } = await setupSearchApp();
  await logic.initialize();
  const creations = holdCloudCalls(cloud, "create-shared-search-scope");
  logic.openShareModal();

  const finished = logic.createSharedSearchLink();
  const { reply } = await creations.next();
  await logic.cleanup();
  reply.reject(failure());
  await finished;

  await expect
    .poll(() => reportsOf("create-shared-link"))
    .toEqual(["search:create-shared-link-failed"]);
  expect(shownErrors).toEqual(shown("Could not create the shared link."));
}, 30_000);

it("shows a shared link that fails beside the open window only", async () => {
  const { logic, cloud, reportsOf, shownErrors } = await setupSearchApp();
  await logic.initialize();
  const creations = holdCloudCalls(cloud, "create-shared-search-scope");
  logic.openShareModal();

  const finished = logic.createSharedSearchLink();
  (await creations.next()).reply.reject(failure());
  await finished;

  expect(logic.state).toMatchObject({
    shareCreationState: "error",
    shareCreationError: "Server unavailable",
  });
  await expect
    .poll(() => reportsOf("create-shared-link"))
    .toEqual(["search:create-shared-link-failed"]);
  expect(shownErrors).toEqual([]);
}, 30_000);

it("does not give a new shared link to the next account", async () => {
  const app = await setupSearchApp();
  const { logic, cloud, uiServices } = app;
  await logic.initialize();
  const copyText = vi.spyOn(uiServices.clipboard, "copyText");
  const creations = holdCloudCalls(cloud, "create-shared-search-scope");
  logic.openShareModal();

  const finished = logic.createSharedSearchLink();
  const { reply } = await creations.next();
  await signInSecondUser(app);
  reply.resolve({ publicToken: "token-of-first-user" });
  await finished;

  expect(logic.state.shareUrl).toBeFalsy();
  expect(copyText).not.toHaveBeenCalled();
}, 30_000);

it("tells the user that a shared link was not copied", async () => {
  const { logic, cloud, uiServices, reportsOf, shownErrors } =
    await setupSearchApp();
  await logic.initialize();
  cloud.setMockResponse("create-shared-search-scope", {
    publicToken: "public-token",
  });
  await logic.createSharedSearchLink();
  expect(logic.state.shareUrl).toContain("public-token");
  vi.spyOn(uiServices.clipboard, "copyText").mockRejectedValue(
    new Error("Denied"),
  );

  await logic.copySharedSearchLink();

  await expect
    .poll(() => reportsOf("copy-shared-link"))
    .toEqual(["search:copy-shared-link-failed"]);
  expect(shownErrors).toEqual(shown("Could not copy the link."));
}, 30_000);

it("tells the user that the sign-in with X did not start", async () => {
  vi.spyOn(AuthBackgroundLogic.prototype, "requestOAuth").mockRejectedValue(
    failure(),
  );
  onTestFinished(() => {
    vi.restoreAllMocks();
  });
  const { logic, reportsOf, shownErrors } = await setupSearchApp();
  await logic.initialize();

  await logic.claimTwitterAccount();

  await expect
    .poll(() => reportsOf("claim-twitter"))
    .toEqual(["search:claim-twitter-account-failed"]);
  expect(shownErrors).toEqual(shown("Could not start the sign-in with X."));
}, 30_000);

it("tells the user that the selected links and items were not copied", async () => {
  const { logic, uiServices, reportsOf, shownErrors } =
    await startWithResults();
  logic.toggleSelection(ids[0]);
  vi.spyOn(uiServices.clipboard, "copyText").mockRejectedValue(
    new Error("Denied"),
  );

  logic.copySelectedUrls();
  await expect
    .poll(() => reportsOf("copy-selection"))
    .toEqual(["search:copy-selection-failed"]);
  expect(shownErrors).toEqual(shown("Could not copy the selected items."));
  await logic.copySelectedResults();

  await expect.poll(() => reportsOf("copy-selection")).toHaveLength(2);
  expect(shownErrors).toHaveLength(2);
}, 30_000);

it("tells the user that a selected item was not added to the AI chat", async () => {
  const { logic, globalLogic, reportsOf, shownErrors } = await startWithResults(
    { dashboardViewType: "mobilePhone" },
  );
  logic.toggleSelection(ids[0]);
  globalLogic.events.listen((event) => {
    if (event.type === "dashboardMentionRequested") throw failure();
  });

  await logic.addSelectedToAi();

  await expect
    .poll(() => reportsOf("agent-chat"))
    .toEqual(["search-add-to-agent-chat-failed"]);
  expect(shownErrors).toEqual(shown("Could not add the item to the AI chat."));
}, 30_000);

it("does not add the items of a selection to the chat of the next account", async () => {
  const app = await startWithResults({ dashboardViewType: "mobilePhone" });
  const { logic, globalLogic } = app;
  ids.forEach((id) => logic.toggleSelection(id));
  const added: string[] = [];
  const first = Promise.withResolvers<void>();
  globalLogic.events.listen(async (event) => {
    if (event.type !== "dashboardMentionRequested") return;
    added.push(event.contentEntityId);
    await first.promise;
  });

  const finished = logic.addSelectedToAi();
  await expect.poll(() => added).toHaveLength(1);
  await signInSecondUser(app);
  first.resolve();
  await finished;

  expect(added).toHaveLength(1);
}, 30_000);

it("shows a search that the current chat refuses one time", async () => {
  const composer = ChatGptComposerBackgroundLogic.prototype;
  vi.spyOn(composer, "hasHostConnection").mockResolvedValue(true);
  vi.spyOn(composer, "addReference").mockRejectedValue(failure());
  onTestFinished(() => {
    vi.restoreAllMocks();
  });
  const { logic, reportsOf, shownErrors } = await startWithResults();

  expect(await logic.openConfiguredExternalAgentChat()).toBe(false);

  await expect
    .poll(() => reportsOf("composer"))
    .toEqual(["search-ask-composer-update-failed"]);
  expect(shownErrors).toEqual(
    shown("Could not add the search results to the current chat."),
  );
}, 30_000);

/** Holds the first save of a tag. */
function holdFirstTag({ globalLogic }: App) {
  const { tags } = globalLogic.plugins;
  const add = tags.addTagForContentEntity;
  const started = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const contentIds: string[] = [];
  vi.spyOn(tags, "addTagForContentEntity").mockImplementation(
    async (params) => {
      contentIds.push(params.contentId);
      started.resolve();
      await release.promise;
      return add(params);
    },
  );
  return { contentIds, started: started.promise, release: release.resolve };
}

it("tags all selected items after the page closes", async () => {
  const app = await startWithResults();
  const { logic } = app;
  ids.forEach((id) => logic.toggleSelection(id));
  const tagging = holdFirstTag(app);

  const finished = logic.addTagsToSelectedEntities(
    crypto.randomUUID(),
    "Memory",
  );
  await tagging.started;
  await logic.cleanup();
  tagging.release();
  await finished;

  expect(tagging.contentIds.toSorted()).toEqual(ids.toSorted());
}, 30_000);

it("does not tag the rest of a selection for the next account", async () => {
  const app = await startWithResults();
  const { logic } = app;
  ids.forEach((id) => logic.toggleSelection(id));
  const tagging = holdFirstTag(app);

  const finished = logic.addTagsToSelectedEntities(
    crypto.randomUUID(),
    "Memory",
  );
  await tagging.started;
  await signInSecondUser(app);
  tagging.release();
  await finished;

  expect(tagging.contentIds).toHaveLength(1);
}, 30_000);

/** Selects an item that the page does not have and opens the selection. */
async function openSelection(app: App) {
  const { logic, storage } = app;
  const missingId = crypto.randomUUID();
  logic.toggleSelection(missingId);
  const answer = Promise.withResolvers<never>();
  const read = vi
    .spyOn(storage.pageInteractions, "getContentEntitiesByIds")
    .mockReturnValue(answer.promise);
  const finished = logic.showSelectionView();
  await vi.waitFor(() => expect(read).toHaveBeenCalled());
  return { missingId, finished, answer };
}

it("reports a selection that does not load one time and does not reject", async () => {
  const app = await startWithResults();
  const { finished, answer } = await openSelection(app);

  answer.reject(failure());
  await finished;

  expect(app.logic.state).toMatchObject({
    loadState: "error",
    errorMessage: "Server unavailable",
  });
  await expect
    .poll(() => app.reportsOf("load-selected"))
    .toEqual(["search:load-selected-results-failed"]);
}, 30_000);

it("does not give the loaded selection to the next account", async () => {
  const app = await startWithResults();
  const { missingId, finished, answer } = await openSelection(app);

  await signInSecondUser(app);
  answer.resolve([{ id: missingId, type: "youtube" }] as never);
  await finished;

  expect(app.globalLogic.state.contentEntities[missingId]).toBeUndefined();
}, 30_000);
