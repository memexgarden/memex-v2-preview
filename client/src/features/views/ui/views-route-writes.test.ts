import { expect, it } from "vitest";
import { setupViewsPage } from "./test-fixtures/views-page";

it("stores one submitted create after the page restarts and keeps the new editor", async () => {
  const { logic, holdNext, titles, cachedTitles } = await setupViewsPage();
  const gate = holdNext("create_view_with_ai");
  logic.openCreateModal({ titleDraft: "First" });
  const save = logic.createView();
  await logic.createView();
  await logic.cleanup();
  await logic.initialize();
  logic.openCreateModal({ titleDraft: "Second" });
  await gate.reached;
  gate.release();
  await save;
  expect(await titles()).toEqual(["First"]);
  expect(cachedTitles()).toEqual(["First"]);
  expect(logic.state.titleDraft).toBe("Second");
  expect(logic.state.isCreateModalOpen).toBe(true);
});

it("deletes a view after the page restarts and clears its deleting mark", async () => {
  const { logic, holdNext, titles, cachedTitles, confirm } =
    await setupViewsPage({ savedTitle: "Old" });
  const gate = holdNext("delete_view_with_ai");
  const deletion = logic.deleteView(logic.state.views[0]!);
  await confirm();
  await gate.reached;
  await logic.cleanup();
  await logic.initialize();
  gate.release();
  await deletion;
  expect(await titles()).toEqual([]);
  expect(cachedTitles()).toEqual([]);
  expect(logic.state.views).toEqual([]);
  expect(logic.state.deletingViewId).toBeNull();
});

it("stores a submitted access change after the page closes", async () => {
  const { logic, holdNext, sql, paths } = await setupViewsPage({
    savedTitle: "Open",
  });
  const view = logic.state.views[0]!;
  const gate = holdNext("set_view_public");
  logic.openShareModal(view);
  const save = logic.setSharingViewPublic(true);
  await logic.cleanup();
  await gate.reached;
  gate.release();
  await save;
  const { rows } = await sql.query<{ access_mode: string }>(
    "select access_mode from public.shared_resources where view_id = $1",
    [view.id],
  );
  expect(rows).toEqual([{ access_mode: "public" }]);
  expect(paths.at(-1)).toBe("set_view_public");
});

it("deletes a view after the page closes", async () => {
  const { logic, holdNext, titles, confirm, paths } = await setupViewsPage({
    savedTitle: "Old",
  });
  const gate = holdNext("delete_view_with_ai");
  const deletion = logic.deleteView(logic.state.views[0]!);
  await confirm();
  await gate.reached;
  await logic.cleanup();
  gate.release();
  await deletion;
  expect(await titles()).toEqual([]);
  expect(paths.at(-1)).toBe("delete_view_with_ai");
});

it("reports a link removal that fails after the page closes", async () => {
  const { logic, sql, cloud, firstUser, capturedErrors, confirm } =
    await setupViewsPage({ savedTitle: "Linked" });
  await sql.query(
    "insert into public.shared_resources (owner_user_id, resource_type, view_id, access_mode, public_token, public_token_hash) values ($1, 'view', $2, 'public_link', 'token-1', 'hash-1')",
    [firstUser.id, logic.state.views[0]!.id],
  );
  await logic.loadViews({ force: true });
  const link = logic.getSharingLinks(logic.state.views[0]!)[0]!;
  const reached = Promise.withResolvers<void>();
  const answer = Promise.withResolvers<never>();
  cloud.setMockResponse("delete-shared-view-link", async () => {
    reached.resolve();
    return answer.promise;
  });
  const removal = logic.deleteSharedViewLink(link);
  await confirm();
  await reached.promise;
  await logic.cleanup();
  answer.reject(new Error("Removal failed"));
  await removal;
  await expect
    .poll(() => capturedErrors)
    .toContainEqual(
      expect.objectContaining({
        type: "captureError",
        options: { context: "View link deletion failed", errorClass: "red" },
      }),
    );
});
