import { expect, it } from "vitest";
import { holdCloudCalls } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import {
  libraryScope,
  setupLinkedViewPage,
  setupViewsPage,
} from "./test-fixtures/views-page";

type Page = Awaited<ReturnType<typeof setupViewsPage>>;

function collectResults({ globalLogic, capturedErrors }: Page) {
  const messages: string[] = [];
  globalLogic.events.listen((event) => {
    if (event.type === "showError") messages.push(event.message);
  });
  return {
    messages,
    reports: () =>
      capturedErrors.flatMap((event) =>
        event.type === "captureError" ? [event.options?.context] : [],
      ),
  };
}

/** A shared View whose access change or link removal waits for the test. */
async function setup(kind: "access" | "link") {
  const page = await setupLinkedViewPage();
  const { logic, confirm, holdNext, link, removal } = page;
  logic.openShareModal(logic.state.views[0]!);
  const results = collectResults(page);
  if (kind === "link") {
    const finished = logic.deleteSharedViewLink(link);
    await confirm();
    await removal.reached;
    return { ...page, ...results, finished, fail: removal.fail };
  }
  const gate = holdNext("set_view_public");
  const finished = logic.setSharingViewPublic(true);
  await gate.reached;
  return { ...page, ...results, finished, fail: gate.fail };
}

const changes = [
  {
    kind: "access",
    report: "View access without a key update failed",
    message:
      "Could not change the access to your View. The earlier access may still apply.",
  },
  {
    kind: "link",
    report: "View link deletion failed",
    message: "Could not remove the link of your View. The link may still work.",
  },
] as const;

const closes = [
  { place: "modal", close: ({ logic }: Page) => logic.closeShareModal() },
  { place: "page", close: ({ logic }: Page) => logic.cleanup() },
];

it.each(
  changes.flatMap((change) => closes.map((close) => ({ ...change, ...close }))),
)(
  "tells the user about a failed $kind change after the $place closes",
  async ({ kind, report, message, close }) => {
    const page = await setup(kind);

    await close(page);
    page.fail(new Error("Server unavailable"));
    await page.finished;

    await expect.poll(page.reports).toEqual([report]);
    expect(page.messages).toEqual([message]);
  },
);

it.each(changes)(
  "shows a failed $kind change only in the open modal",
  async ({ kind, report }) => {
    const page = await setup(kind);

    page.fail(new Error("Server unavailable"));
    await page.finished;

    await expect.poll(page.reports).toEqual([report]);
    expect(page.messages).toEqual([]);
    const { sharePublicAccessError, shareCreationError, isSharingViewPublic } =
      page.logic.state;
    expect(sharePublicAccessError ?? shareCreationError).toBeTruthy();
    expect(isSharingViewPublic).toBe(false);
  },
);

it.each(changes)(
  "shows no failed $kind change to the next account",
  async ({ kind, report }) => {
    const page = await setup(kind);

    await page.signInSecondAccount();
    page.fail(new Error("Server unavailable"));
    await page.finished;

    await expect.poll(page.reports).toEqual([report]);
    expect(page.messages).toEqual([]);
    expect(page.logic.state).toMatchObject({
      sharePublicAccessError: null,
      deleteSharedViewLinkError: null,
      shareCreationError: null,
    });
  },
);

it("does not run a waiting access change for the next account", async () => {
  const page = await setup("link");
  const waiting = page.logic.setSharingViewPublic(true);

  await page.signInSecondAccount();
  page.fail(new Error("Server unavailable"));
  await Promise.all([page.finished, waiting]);

  expect(page.paths).not.toContain("set_view_public");
  // Only the removal ran and failed.
  await expect.poll(page.reports).toEqual(["View link deletion failed"]);
  expect(page.messages).toEqual([]);
});

it("does not remove a link that the next account confirms", async () => {
  const page = await setupLinkedViewPage();
  const requests = holdCloudCalls(page.cloud, "delete-shared-view-link");
  const deletion = page.logic.deleteSharedViewLink(page.link);
  await expect
    .poll(() => page.logic.plugins.confirmation.state.request)
    .not.toBeNull();

  await page.signInSecondAccount();
  page.logic.plugins.confirmation.confirm();
  await deletion;

  expect(requests.calls).toEqual([]);
});

/** The share modal of a View whose owner has no display name in the cache. */
async function setupUnnamedOwner() {
  const page = await setupViewsPage({ savedTitle: "First" });
  await page.storage.views.createView(page.firstUser.id, {
    title: "Second",
    scope: libraryScope,
  });
  await page.logic.loadViews({ force: true });
  page.globalLogic.acceptAuthenticatedUser({ ...page.firstUser, name: "" });
  page.globalLogic.clearPublicUserProfileCache();
  const requests = holdCloudCalls<{ viewId: string }>(page.cloud, "share-view");
  const view = (title: string) =>
    page.logic.state.views.find((candidate) => candidate.title === title)!;
  page.logic.openShareModal(view("First"));
  return { ...page, ...collectResults(page), requests, view };
}

it("creates no link when the account changes during the name read", async () => {
  const page = await setupUnnamedOwner();
  const names = page.holdNext("user_public_profiles");
  const creation = page.logic.createSharedViewLinkWithDisplayNameGate();
  await names.reached;

  await page.signInSecondAccount();
  names.release();
  await creation;

  expect(page.requests.calls).toEqual([]);
  expect(page.logic.state.isShareDisplayNameGateOpen).toBe(false);
});

it("creates no link for a View that opens during the name read", async () => {
  const page = await setupUnnamedOwner();
  const names = page.holdNext("user_public_profiles");
  const creation = page.logic.createSharedViewLinkWithDisplayNameGate();
  await names.reached;

  page.logic.openShareModal(page.view("Second"));
  names.release();
  await creation;

  expect(page.requests.calls).toEqual([]);
});

it.each(["answer", "failure"] as const)(
  "keeps the %s of a link creation from the next account",
  async (result) => {
    const page = await setupUnnamedOwner();
    const creation = page.logic.createSharedViewLink();
    const { reply } = await page.requests.next();

    await page.signInSecondAccount();
    page.logic.closeShareModal();
    if (result === "failure") reply.reject(new Error("Server unavailable"));
    else
      reply.resolve({
        sharedResourceId: "link-1",
        accessMode: "public_link",
        publicToken: "token-1",
      });
    await creation;

    await expect
      .poll(page.reports)
      .toEqual(result === "failure" ? ["views:create-share-link"] : []);
    expect(page.messages).toEqual([]);
    expect(page.logic.state.shareUrl).toBeUndefined();
  },
);

it("does not delete a View that the next account confirms", async () => {
  const page = await setupViewsPage({ savedTitle: "Old" });
  const deletion = page.logic.deleteView(page.logic.state.views[0]!);
  await expect
    .poll(() => page.logic.plugins.confirmation.state.request)
    .not.toBeNull();

  await page.signInSecondAccount();
  page.logic.plugins.confirmation.confirm();
  await deletion;

  expect(page.paths).not.toContain("delete_view_with_ai");
  expect(page.logic.state.deletingViewId).toBeNull();
});

it("shows no failed View deletion to the next account", async () => {
  const page = await setupViewsPage({ savedTitle: "Old" });
  const { reports } = collectResults(page);
  const gate = page.holdNext("delete_view_with_ai");
  const deletion = page.logic.deleteView(page.logic.state.views[0]!);
  await page.confirm();
  await gate.reached;

  await page.signInSecondAccount();
  gate.fail(new Error("Server unavailable"));
  await deletion;

  await expect.poll(reports).toEqual(["View deletion failed"]);
  expect(page.logic.state).toMatchObject({
    createError: null,
    deletingViewId: null,
  });
});

it.each(["same", "next"] as const)(
  "reports a queued deletion failure after restart with the %s account active",
  async (account) => {
    const page = await setup("link");
    const { logic } = page;
    const view = logic.state.views[0]!;
    const requests = page.holdRequests("POST", ["delete_view_with_ai"]);
    const deletion = logic.deleteView(view);
    await page.confirm();
    await expect.poll(() => logic.state.deletingViewId).toBe(view.id);
    expect(requests).toHaveLength(0);

    await logic.cleanup();
    await logic.initialize();
    page.removal.finish();
    await expect.poll(() => requests.length).toBe(1);
    if (account === "next") await page.signInSecondAccount();
    logic.openCreateModal({ titleDraft: "Replacement" });
    requests[0]!.fail();
    await Promise.all([page.finished, deletion]);

    await expect.poll(page.reports).toEqual(["View deletion failed"]);
    expect(page.messages).toEqual(
      account === "same" ? ["The View could not be deleted. Try again."] : [],
    );
    expect(await page.titles()).toEqual([view.title]);
    expect(logic.state).toMatchObject({
      titleDraft: "Replacement",
      createError: null,
      deletingViewId: null,
    });
  },
);

it("captures a failed save after teardown without notifying the next account", async () => {
  const page = await setupViewsPage();
  const { reports, messages } = collectResults(page);
  const requests = page.holdRequests("POST", ["create_view_with_ai"]);
  page.logic.openCreateModal({ titleDraft: "First" });
  const save = page.logic.createView();
  await expect.poll(() => requests.length).toBe(1);

  await page.logic.cleanup();
  await page.signInSecondAccount();
  await page.logic.initialize();
  page.logic.openCreateModal({ titleDraft: "Replacement" });
  requests[0]!.fail();
  await save;

  await expect.poll(reports).toEqual(["View save failed"]);
  expect(messages).toEqual([]);
  expect(await page.titles()).toEqual([]);
  expect(page.logic.state).toMatchObject({
    titleDraft: "Replacement",
    createError: null,
  });
});
