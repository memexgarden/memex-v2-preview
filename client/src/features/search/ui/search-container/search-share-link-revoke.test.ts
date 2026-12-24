import { expect, it } from "vitest";
import { holdCloudCalls } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { setupSearchApp } from "./test-search-app";

const link = {
  sharedResourceId: "123e4567-e89b-42d3-a456-426614174000",
  publicToken: "public-token",
};

async function startRevoke() {
  const app = await setupSearchApp();
  const lists = holdCloudCalls(app.cloud, "list-shared-search-links");
  const revokes = holdCloudCalls(app.cloud, "delete-shared-search-link");
  await app.logic.initialize();
  app.logic.openShareModal();
  (await lists.next()).reply.resolve({ links: [link] });
  await expect.poll(() => app.logic.state.sharedLinks).toHaveLength(1);

  app.logic.plugins.confirmation.mountDialog();
  const finished = app.logic.deleteExistingSharedSearchLink(
    app.logic.state.sharedLinks[0],
  );
  app.logic.plugins.confirmation.confirm();
  const { reply } = await revokes.next();
  return { ...app, finished, reply };
}

const failedRevokeMessage = {
  type: "showError",
  errorCategory: "red",
  message: "Could not revoke the shared link. The link may still be public.",
};

it.each([
  ["the search closes", "cleanup"],
  ["the share window closes", "closeShareModal"],
] as const)(
  "reports a failed revoke one time after %s",
  async (_, close) => {
    const { logic, finished, reply, reportsOf, shownErrors } =
      await startRevoke();

    await logic[close]();
    reply.reject(new Error("Server unavailable"));
    await finished;

    await expect
      .poll(() => reportsOf("revoke-shared-link"))
      .toEqual(["search:revoke-shared-link-failed"]);
    expect(shownErrors).toEqual([failedRevokeMessage]);
  },
  30_000,
);

it("shows a failed revoke in the open share window only and keeps the link", async () => {
  const { logic, finished, reply, reportsOf, shownErrors } =
    await startRevoke();

  reply.reject(new Error("Server unavailable"));
  await finished;

  expect(logic.state).toMatchObject({
    sharedLinks: [link],
    sharedLinksLoadError: "Server unavailable",
    deletingSharedResourceId: null,
  });
  await expect
    .poll(() => reportsOf("revoke-shared-link"))
    .toEqual(["search:revoke-shared-link-failed"]);
  expect(shownErrors).toEqual([]);
}, 30_000);

it("removes a revoked link from the window without an error", async () => {
  const { logic, finished, reply, shownErrors } = await startRevoke();

  reply.resolve({ success: true });
  await finished;

  expect(logic.state).toMatchObject({
    sharedLinks: [],
    sharedLinksLoadError: null,
    deletingSharedResourceId: null,
  });
  expect(shownErrors).toEqual([]);
}, 30_000);

it("reports a failed revoke but shows nothing to the next account", async () => {
  const app = await startRevoke();

  await app.switchTo(app.second);
  app.globalLogic.acceptAuthenticatedUser(app.secondUser);
  app.reply.reject(new Error("Server unavailable"));
  await app.finished;

  await expect
    .poll(() => app.reportsOf("revoke-shared-link"))
    .toEqual(["search:revoke-shared-link-failed"]);
  expect(app.logic.state).toMatchObject({
    sharedLinksLoadError: null,
    deletingSharedResourceId: null,
  });
  expect(app.shownErrors).toEqual([]);
}, 30_000);
