import { expect, it, onTestFinished, vi } from "vitest";
import type { SharedResourceGrantListItem } from "@app/common/features/sharing/types";
import {
  buildSavedPage,
  holdCloudCalls,
  setupSharedReadApp,
} from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import type { NotesListViewLogicProps } from "../utils/notes-list-view-state";
import { NotesListViewLogic } from "./notes-list-view-logic";
import { buildShareLink, CONTENT_ID } from "./test-notes-list-view-logic";

const reader: SharedResourceGrantListItem = {
  grantId: "grant-1",
  userId: "reader-1",
  role: "viewer",
  name: "Reader",
};

/** The open share dropdown of a signed-in user. Only the cloud service gives test answers. */
async function openShareDropdown() {
  const app = await setupSharedReadApp();
  const { bgModules, capturedErrors, cloud, globalLogic, uiServices } = app;
  cloud.setMockResponse("ensure-shared-library-entry-link", buildShareLink());
  cloud.setMockResponse("list-shared-resource-grants", { grants: [reader] });
  const shownErrors: string[] = [];
  globalLogic.events.listen((event) => {
    if (event.type === "showError") shownErrors.push(event.message);
  });
  const sourceTitles: unknown[] = [];
  const inputs: NotesListViewLogicProps = {
    initialNewNoteContentPresent: false,
    browserWindow: null,
    contentEntityId: CONTENT_ID,
    resolvedContentEntityId: CONTENT_ID,
    canUseNamedEntityIndexing: false,
    namedEntityAssociationsSearch: bgModules.search,
    shouldShowNamedEntitiesOption: false,
    share: {
      canShareNotes: true,
      globalContentEntityId: CONTENT_ID,
      resolvedContentEntity: buildSavedPage(CONTENT_ID),
      refreshSharedNoteSourcesForCurrentContent: async () => undefined,
      updateSharedNoteSourceTitle: (...title) => sourceTitles.push(title),
    },
    currentUserId: app.firstUser.id,
  };
  const view = new NotesListViewLogic({
    globalLogic,
    bgModules,
    services: uiServices,
    initialInputs: inputs,
  });
  onTestFinished(() => view.cleanup());
  await view.initialize();
  const { share } = view.plugins;
  view.setShareDropdownOpen(true);
  await share.ensureViewerShareLink();
  await expect.poll(() => view.state.shareGrants).toEqual([reader]);
  return {
    ...app,
    view,
    share,
    shownErrors,
    sourceTitles,
    reports: () =>
      capturedErrors.flatMap((event) =>
        event.type === "captureError" ? [event.options?.context] : [],
      ),
    signInSecondUser: async () => {
      await app.switchTo(app.second);
      globalLogic.acceptAuthenticatedUser(app.secondUser);
      view.receiveInputs({ ...inputs, currentUserId: app.secondUser.id });
    },
  };
}

type ShareApp = Awaited<ReturnType<typeof openShareDropdown>>;

const accessChanges = [
  {
    label: "permission change",
    request: "update-shared-library-entry-link-permission",
    report: "notes-list:update-share-permission-failed",
    message:
      "Could not change the access to your shared notes. The earlier access may still apply.",
    change: (app: ShareApp) =>
      app.share.updateSharePermission("invite_required"),
  },
  {
    label: "removal of a person",
    request: "delete-shared-resource-grant",
    report: "notes-list:remove-share-grant-failed",
    message:
      "Could not remove a person from your shared notes. This person may still have access.",
    change: (app: ShareApp) => app.share.removeShareGrant(reader),
  },
];

const otherWrites = [
  {
    label: "title save",
    request: "update-shared-library-entry-link-metadata",
    report: "notes-list:save-share-title-failed",
    change: (app: ShareApp) => app.share.saveShareTitle("New title"),
  },
  {
    label: "new link",
    request: "ensure-shared-library-entry-link",
    report: "notes-list:create-share-link-failed",
    change: (app: ShareApp) => app.share.ensureViewerShareLink(),
  },
];

it.each(accessChanges)(
  "reports a failed $label one time and tells the user after the list closes",
  async ({ request, report, message, change }) => {
    const app = await openShareDropdown();
    const requests = holdCloudCalls(app.cloud, request);
    const finished = change(app);
    const { reply } = await requests.next();

    await app.view.cleanup();
    reply.reject(new Error("Server unavailable"));
    await finished;

    await expect.poll(app.reports).toEqual([report]);
    expect(app.shownErrors).toEqual([message]);
    expect(requests.calls).toHaveLength(1);
  },
  30_000,
);

it.each(accessChanges)(
  "tells the user about a failed $label after the dropdown closes",
  async ({ request, report, message, change }) => {
    const app = await openShareDropdown();
    const requests = holdCloudCalls(app.cloud, request);
    const finished = change(app);
    const { reply } = await requests.next();

    app.share.closeShareDropdown();
    reply.reject(new Error("Server unavailable"));
    await finished;

    await expect.poll(app.reports).toEqual([report]);
    expect(app.shownErrors).toEqual([message]);
  },
  30_000,
);

it.each([...accessChanges, ...otherWrites])(
  "shows a failed $label only in the open dropdown",
  async ({ request, report, change }) => {
    const app = await openShareDropdown();
    const requests = holdCloudCalls(app.cloud, request);
    const finished = change(app);
    const { reply } = await requests.next();

    reply.reject(new Error("Server unavailable"));
    await finished;

    await expect.poll(app.reports).toEqual([report]);
    expect(app.view.state).toMatchObject({
      shareError: "Server unavailable",
      sharePermission: "read",
      removingGrantUserId: null,
      isSharePermissionSaving: false,
      isShareTitleSaving: false,
    });
    expect(app.shownErrors).toEqual([]);
  },
  30_000,
);

it.each(otherWrites)(
  "reports a failed $label one time after the list closes",
  async ({ request, report, change }) => {
    const app = await openShareDropdown();
    const requests = holdCloudCalls(app.cloud, request);
    const finished = change(app);
    const { reply } = await requests.next();

    await app.view.cleanup();
    reply.reject(new Error("Server unavailable"));
    await finished;

    await expect.poll(app.reports).toEqual([report]);
    expect(app.shownErrors).toEqual([]);
  },
  30_000,
);

it("reports an invite that fails after the list closes", async () => {
  const app = await openShareDropdown();
  app.view.setSharePermission("invite_required");
  const invites = holdCloudCalls(
    app.cloud,
    "create-shared-library-entry-invite",
  );
  const finished = app.share.copyShareInviteLink("read");
  const { reply } = await invites.next();

  await app.view.cleanup();
  reply.reject(new Error("Server unavailable"));
  await finished;

  await expect.poll(app.reports).toEqual(["notes-list:copy-share-link-failed"]);
  expect(app.shownErrors).toEqual([]);
}, 30_000);

it.each([...accessChanges, ...otherWrites])(
  "keeps a failed $label away from the next account",
  async ({ request, report, change }) => {
    const app = await openShareDropdown();
    const requests = holdCloudCalls(app.cloud, request);
    const finished = change(app);
    const { reply } = await requests.next();

    await app.signInSecondUser();
    reply.reject(new Error("Server unavailable"));
    await finished;

    await expect.poll(app.reports).toEqual([report]);
    expect(app.shownErrors).toEqual([]);
    expect(app.view.state).toMatchObject({
      shareError: null,
      removingGrantUserId: null,
      isSharePermissionSaving: false,
      isShareTitleSaving: false,
    });
  },
  30_000,
);

it("does not show a saved title to the next account", async () => {
  const app = await openShareDropdown();
  const titles = holdCloudCalls(
    app.cloud,
    "update-shared-library-entry-link-metadata",
  );
  const finished = app.share.saveShareTitle("New title");
  const { reply } = await titles.next();

  await app.signInSecondUser();
  reply.resolve({ success: true });

  expect(await finished).toBeNull();
  expect(app.sourceTitles).toEqual([]);
  expect(app.view.state.shareLink).toBeNull();
}, 30_000);

it("does not save the title of the earlier account in a new link", async () => {
  const app = await openShareDropdown();
  app.view.setShareLink(null);
  const links = holdCloudCalls(app.cloud, "ensure-shared-library-entry-link");
  const titles = holdCloudCalls(
    app.cloud,
    "update-shared-library-entry-link-metadata",
  );
  const finished = app.share.saveShareTitle("New title");
  const { reply } = await links.next();

  await app.signInSecondUser();
  reply.resolve(buildShareLink());

  expect(await finished).toBeNull();
  expect(titles.calls).toEqual([]);
  expect(app.view.state.shareLink).toBeNull();
}, 30_000);

it("does not show the shared users of the earlier account", async () => {
  const app = await openShareDropdown();
  const grants = holdCloudCalls(app.cloud, "list-shared-resource-grants");
  await app.share.ensureViewerShareLink();
  const { reply } = await grants.next();

  await app.signInSecondUser();
  reply.resolve({ grants: [reader] });
  await new Promise((resolve) => setTimeout(resolve, 20));

  expect(app.view.state.shareGrants).toEqual([]);
}, 30_000);

it("can change the access again after the list opens again", async () => {
  const app = await openShareDropdown();
  const permissions = holdCloudCalls(
    app.cloud,
    "update-shared-library-entry-link-permission",
  );
  const removals = holdCloudCalls(app.cloud, "delete-shared-resource-grant");
  const finished = Promise.all([
    app.share.updateSharePermission("invite_required"),
    app.share.removeShareGrant(reader),
  ]);
  const permission = await permissions.next();
  const removal = await removals.next();
  await app.view.cleanup();
  permission.reply.resolve({ accessMode: "granted" });
  removal.reply.resolve({ success: true });
  await finished;

  await app.view.initialize();

  expect(app.view.state).toMatchObject({
    isSharePermissionSaving: false,
    removingGrantUserId: null,
  });
}, 30_000);

it.each([
  { answer: "finished", access: "invite_required" },
  { answer: "failed", access: "read" },
])(
  "waits for a running change that $answer after the list opened again",
  async ({ answer, access }) => {
    const app = await openShareDropdown();
    const permissions = holdCloudCalls(
      app.cloud,
      "update-shared-library-entry-link-permission",
    );
    const finished = app.share.updateSharePermission("invite_required");
    const { reply } = await permissions.next();

    await app.view.cleanup();
    await app.view.initialize();
    expect(app.view.state.isSharePermissionSaving).toBe(true);
    await app.share.ensureViewerShareLink();
    if (answer === "failed") reply.reject(new Error("Server unavailable"));
    else reply.resolve({ accessMode: "granted" });
    await finished;

    expect(app.view.state).toMatchObject({
      isSharePermissionSaving: false,
      sharePermission: access,
    });
  },
  30_000,
);

it("shows the earlier access when a change failed while the list was closed", async () => {
  const app = await openShareDropdown();
  const permissions = holdCloudCalls(
    app.cloud,
    "update-shared-library-entry-link-permission",
  );
  const finished = app.share.updateSharePermission("invite_required");
  const { reply } = await permissions.next();
  await app.view.cleanup();
  reply.reject(new Error("Server unavailable"));
  await finished;

  await app.view.initialize();

  expect(app.view.state).toMatchObject({
    isSharePermissionSaving: false,
    sharePermission: "read",
  });
}, 30_000);

it("keeps a change that ended while the list was closed from the next account", async () => {
  const app = await openShareDropdown();
  const titles = holdCloudCalls(
    app.cloud,
    "update-shared-library-entry-link-metadata",
  );
  const finished = app.share.saveShareTitle("New title");
  const { reply } = await titles.next();
  await app.view.cleanup();
  reply.resolve({ success: true });
  await finished;

  await app.signInSecondUser();
  await app.view.initialize();

  expect(app.view.state.shareTitleInput).not.toBe("New title");
  expect(app.view.state.shareLink?.title).not.toBe("New title");
}, 30_000);

it("shows a new title and a new access that both ended while the list was closed", async () => {
  const app = await openShareDropdown();
  const titles = holdCloudCalls(
    app.cloud,
    "update-shared-library-entry-link-metadata",
  );
  const permissions = holdCloudCalls(
    app.cloud,
    "update-shared-library-entry-link-permission",
  );
  const finished = Promise.all([
    app.share.saveShareTitle("New title"),
    app.share.updateSharePermission("invite_required"),
  ]);
  const title = await titles.next();
  const permission = await permissions.next();
  await app.view.cleanup();
  title.reply.resolve({ success: true });
  permission.reply.resolve({ accessMode: "granted" });
  await finished;

  await app.view.initialize();

  expect(app.view.state).toMatchObject({
    shareLink: { title: "New title", accessMode: "granted" },
    shareTitleInput: "New title",
    sharePermission: "invite_required",
  });
}, 30_000);

/** The user of the open dropdown has no display name in the cache. */
function removeName({ globalLogic, firstUser }: ShareApp) {
  globalLogic.acceptAuthenticatedUser({ ...firstUser, name: "" });
  globalLogic.clearPublicUserProfileCache();
}

it("makes no link for an account that signs in during the name read", async () => {
  const app = await openShareDropdown();
  removeName(app);
  const links = holdCloudCalls(app.cloud, "ensure-shared-library-entry-link");
  const names = app.holdNext("user_public_profiles");
  app.share.openShareDropdown();
  await names.reached;

  await app.signInSecondUser();
  names.release();
  await app.globalLogic.hydrateCurrentUserPublicProfile();

  expect(links.calls).toEqual([]);
  expect(app.view.state.isShareDisplayNameGateOpen).toBe(false);
}, 30_000);

it("asks for a name after a failed name read, and reports the read one time", async () => {
  const app = await openShareDropdown();
  removeName(app);
  const links = holdCloudCalls(app.cloud, "ensure-shared-library-entry-link");
  const names = app.holdNext("user_public_profiles");
  app.share.openShareDropdown();
  await names.reached;

  names.fail(new Error("Connection closed"));

  await expect.poll(() => app.view.state.isShareDisplayNameGateOpen).toBe(true);
  await expect
    .poll(app.reports)
    .toEqual(["global-ui-state:current-user-profile"]);
  expect(app.view.state.shareState).toBe("idle");
  expect(links.calls).toEqual([]);
}, 30_000);
