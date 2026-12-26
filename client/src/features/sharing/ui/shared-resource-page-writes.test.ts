import { expect, it } from "vitest";
import type { VisitedSharedLinkListItem } from "@app/common/features/sharing/types";
import { holdCloudCalls } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { setupSharedPage } from "./test-shared-resource-page";

const link = (sharedResourceId: string) =>
  ({ sharedResourceId }) as VisitedSharedLinkListItem;

/** The shared page of a signed-in user with two visited links. */
async function openSharedPage() {
  const app = await setupSharedPage({ links: [link("first"), link("second")] });
  const { capturedErrors, globalLogic, logic } = app;
  const shownErrors: string[] = [];
  globalLogic.events.listen((event) => {
    if (event.type === "showError") shownErrors.push(event.message);
  });
  await logic.initialize();
  await expect.poll(() => logic.state.visitedSharedLinks).toHaveLength(2);
  logic.plugins.confirmation.mountDialog();
  return {
    ...app,
    shownErrors,
    reports: () =>
      capturedErrors.flatMap((event) =>
        event.type === "captureError" ? [event.options?.context] : [],
      ),
    signInSecondUser: async () => {
      await app.switchTo(app.second);
      globalLogic.acceptAuthenticatedUser(app.secondUser);
      app.cloud.setMockResponse("list-visited-shared-search-links", {
        links: [link("of-second-user")],
      });
      app.logic.receiveInputs({
        ...app.inputs,
        currentUserId: app.secondUser.id,
      });
    },
  };
}

type SharedPage = Awaited<ReturnType<typeof openSharedPage>>;

const removal = {
  label: "removal",
  request: "delete-visited-shared-search-link",
  report: "shared-page:remove-visited-link-failed",
  start: (app: SharedPage) => {
    const finished = app.logic.deleteVisitedSharedLink(link("first"));
    app.logic.plugins.confirmation.confirm();
    return finished;
  },
  saved: [link("second")],
};
const rename = {
  label: "new name",
  request: "update-visited-shared-search-link-alias",
  report: "shared-page:rename-visited-link-failed",
  start: (app: SharedPage) => {
    app.logic.startEditingVisitedSharedLinkAlias(link("first"));
    app.logic.setVisitedLinkAliasDraft(" My name ");
    return app.logic.saveVisitedSharedLinkAlias(link("first"));
  },
  saved: [{ ...link("first"), alias: "My name" }, link("second")],
};

it.each([
  {
    ...removal,
    shown: ["Could not remove the shared link from your visited list."],
  },
  { ...rename, shown: [] },
])(
  "reports a failed $label one time after the page closes",
  async ({ request, report, start, shown }) => {
    const app = await openSharedPage();
    const requests = holdCloudCalls(app.cloud, request);
    const finished = start(app);
    const { reply } = await requests.next();

    await app.logic.cleanup();
    reply.reject(new Error("Server unavailable"));
    await finished;

    await expect.poll(app.reports).toEqual([report]);
    expect(app.shownErrors).toEqual(shown);
  },
  30_000,
);

it.each([removal, rename])(
  "shows a failed $label only on the open page",
  async ({ request, report, start }) => {
    const app = await openSharedPage();
    const requests = holdCloudCalls(app.cloud, request);
    const finished = start(app);
    const { reply } = await requests.next();

    reply.reject(new Error("Server unavailable"));
    await finished;

    await expect.poll(app.reports).toEqual([report]);
    expect(app.shownErrors).toEqual([]);
    expect(app.logic.state).toMatchObject({
      visitedSharedLinks: [link("first"), link("second")],
      visitedSharedLinksError: "Server unavailable",
      deletingVisitedSharedResourceId: null,
      savingVisitedSharedResourceId: null,
    });
  },
  30_000,
);

it.each([removal, rename])(
  "puts a finished $label in the global list after the page closes",
  async ({ request, start, saved }) => {
    const app = await openSharedPage();
    const requests = holdCloudCalls(app.cloud, request);
    const finished = start(app);
    const { reply } = await requests.next();

    await app.logic.cleanup();
    reply.resolve({ success: true });
    await finished;

    expect(app.globalLogic.state.visitedSharedLinks).toEqual(saved);
    expect(app.reports()).toEqual([]);

    await app.logic.initialize();
    expect(app.logic.state).toMatchObject({
      deletingVisitedSharedResourceId: null,
      savingVisitedSharedResourceId: null,
    });
  },
  30_000,
);

it.each([
  { ...removal, answer: "finished" },
  { ...rename, answer: "finished" },
  { ...removal, answer: "failed" },
  { ...rename, answer: "failed" },
])(
  "keeps the links of the next account after a $answer $label",
  async ({ request, report, start, answer }) => {
    const app = await openSharedPage();
    const requests = holdCloudCalls(app.cloud, request);
    const finished = start(app);
    const { reply } = await requests.next();

    await app.signInSecondUser();
    if (answer === "failed") reply.reject(new Error("Server unavailable"));
    else reply.resolve({ success: true });
    await finished;

    await expect
      .poll(() => app.logic.state.visitedSharedLinks)
      .toEqual([link("of-second-user")]);
    expect(app.globalLogic.state.visitedSharedLinks).toEqual([
      link("of-second-user"),
    ]);
    expect(app.logic.state).toMatchObject({
      visitedSharedLinksError: null,
      deletingVisitedSharedResourceId: null,
      savingVisitedSharedResourceId: null,
    });
    await expect.poll(app.reports).toEqual(answer === "failed" ? [report] : []);
    expect(app.shownErrors).toEqual([]);
  },
  30_000,
);

it("removes nothing when the account changes before the answer", async () => {
  const app = await openSharedPage();
  const requests = holdCloudCalls(app.cloud, removal.request);
  const finished = app.logic.deleteVisitedSharedLink(link("first"));
  await app.signInSecondUser();
  app.logic.plugins.confirmation.confirm();
  await finished;
  expect(requests.calls).toEqual([]);
}, 30_000);

it.each([
  { ...removal, busy: "deletingVisitedSharedResourceId" },
  { ...rename, busy: "savingVisitedSharedResourceId" },
] as const)(
  "stays busy during a $label that still runs when the page opens again",
  async ({ request, start, busy }) => {
    const app = await openSharedPage();
    const requests = holdCloudCalls(app.cloud, request);
    const finished = start(app);
    const { reply } = await requests.next();

    await app.logic.cleanup();
    await app.logic.initialize();
    expect(app.logic.state[busy]).toBe("first");
    reply.resolve({ success: true });
    await finished;

    expect(app.logic.state[busy]).toBeNull();
  },
  30_000,
);

it("keeps a typed name when the page opens again", async () => {
  const app = await openSharedPage();
  app.logic.startEditingVisitedSharedLinkAlias(link("first"));
  app.logic.setVisitedLinkAliasDraft("My na");

  await app.logic.cleanup();
  await app.logic.initialize();

  expect(app.logic.state).toMatchObject({
    editingVisitedSharedResourceId: "first",
    visitedLinkAliasDraft: "My na",
  });
}, 30_000);
