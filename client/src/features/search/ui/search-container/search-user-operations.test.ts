import { Effect } from "effect";
import { expect, it, vi } from "vitest";
import { withExpectedConsoleCalls } from "@app/common/features/core/utils/expected-console";
import {
  holdCloudCalls,
  seedOwnNote,
} from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { setupSearchApp, startWithResults } from "./test-search-app";
import { fixtureResults, ids } from "./test-search-logic";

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
  const { logic, webExtAPIs, reportsOf, shownErrors } = await setupSearchApp();
  await logic.initialize();
  vi.spyOn(webExtAPIs.runtime, "sendMessage").mockRejectedValue(failure());

  await withExpectedConsoleCalls({
    expectations: [
      {
        method: "error",
        messageIncludes: "Error creating offscreen document",
        minCalls: 2,
        maxCalls: 2,
      },
    ],
    run: () => logic.claimTwitterAccount(),
  });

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
  const { logic, reportsOf, shownErrors } = await startWithResults(undefined, {
    composerService: {
      getContext: () => Effect.succeed({ available: true, content: [] }),
      updateContext: () => Effect.fail(failure()),
    },
  });

  expect(await logic.openConfiguredExternalAgentChat()).toBe(false);

  await expect
    .poll(() => reportsOf("composer"))
    .toEqual(["search-ask-composer-update-failed"]);
  expect(shownErrors).toEqual(
    shown("Could not add the search results to the current chat."),
  );
}, 30_000);

/**
 * The answer to the first tag save waits for `release`, so a test can close the
 * page or change the account before the other saves start.
 */
async function startTagging(app: App) {
  const { logic, sql, firstUser, holdNext } = app;
  for (const { id, external_id } of fixtureResults) {
    await sql.query(
      `with entity as (
         insert into public.content_entities(id,type,metadata,external_id)
         values ($1,'youtube','{}',$2)
         on conflict (id) do nothing)
       insert into public.user_content_entities(user_id,content_id)
       values ($3,$1)`,
      [id, external_id, firstUser.id],
    );
    logic.toggleSelection(id);
  }
  const tagId = crypto.randomUUID();
  const firstSave = holdNext("user_content_entity_tags");
  const finished = logic.addTagsToSelectedEntities(tagId, "Memory");
  await firstSave.reached;
  return {
    finished,
    release: firstSave.release,
    taggedIds: async () => {
      const { rows } = await sql.query<{ content_entity_id: string }>(
        `select content_entity_id
           from public.user_content_entity_tags where tag_id = $1`,
        [tagId],
      );
      return rows.map((row) => row.content_entity_id).toSorted();
    },
  };
}

it("tags all selected items after the page closes", async () => {
  const app = await startWithResults();
  const tagging = await startTagging(app);

  await app.logic.cleanup();
  tagging.release();
  await tagging.finished;

  expect(await tagging.taggedIds()).toEqual(ids.toSorted());
}, 30_000);

it("does not tag the rest of a selection for the next account", async () => {
  const app = await startWithResults();
  const tagging = await startTagging(app);

  await signInSecondUser(app);
  tagging.release();
  await tagging.finished;

  expect(await tagging.taggedIds()).toHaveLength(1);
}, 30_000);

/**
 * The page has no copy of the selected item, so the selection must read it. The
 * read waits until the test releases or fails it.
 */
async function openSelection(app: App) {
  const { logic, holdNext } = app;
  const { page } = await seedOwnNote(app);
  logic.toggleSelection(page);
  const read = holdNext("get_content_entities");
  const finished = logic.showSelectionView();
  await read.reached;
  return { page, finished, read };
}

it("reports a selection that does not load one time and does not reject", async () => {
  const app = await startWithResults();
  const { finished, read } = await openSelection(app);

  read.fail(failure());
  await finished;

  expect(app.logic.state).toMatchObject({
    loadState: "error",
    errorMessage: expect.stringContaining("Server unavailable"),
  });
  await expect
    .poll(() => app.reportsOf("load-selected"))
    .toEqual(["search:load-selected-results-failed"]);
}, 30_000);

it("does not give the loaded selection to the next account", async () => {
  const app = await startWithResults();
  const { page, finished, read } = await openSelection(app);

  await signInSecondUser(app);
  read.release();
  await finished;

  expect(app.globalLogic.state.contentEntities[page]).toBeUndefined();
}, 30_000);
