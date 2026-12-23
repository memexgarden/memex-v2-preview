import type {
  DeleteSharedViewLinkInput,
  DeleteSharedViewLinkOutput,
} from "@app/common/features/views/types";
import { expect, it, vi } from "vitest";
import { setupViewsPage } from "./test-fixtures/views-page";

/** The server function that removes a link, with its real Logic and storage. */
async function loadLinkRemoval(db: object, userId: string) {
  const server = "../../../../../server/src/features";
  const { deleteSharedViewLink } = await vi.importActual<{
    deleteSharedViewLink(
      input: DeleteSharedViewLinkInput,
      deps: object,
    ): Promise<DeleteSharedViewLinkOutput>;
  }>(`${server}/views/handlers/index.ts`);
  const { ViewsLogic } = await vi.importActual<{
    ViewsLogic: new (deps: object) => object;
  }>(`${server}/views/logic/views-logic.ts`);
  const { SharingStorage } = await vi.importActual<{
    SharingStorage: new (deps: object) => object;
  }>(`${server}/sharing/storage/sharing-storage.ts`);
  const viewsWorkflow = new ViewsLogic({
    db,
    storage: { sharing: new SharingStorage({ db }) },
  });
  return (input: DeleteSharedViewLinkInput) =>
    deleteSharedViewLink(input, { viewsWorkflow, userId });
}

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

it("removes a deleted view from the cache after the page closes", async () => {
  const { logic, holdNext, titles, cachedTitles, confirm, paths } =
    await setupViewsPage({ savedTitle: "Old" });
  const gate = holdNext("delete_view_with_ai");
  const deletion = logic.deleteView(logic.state.views[0]!);
  await confirm();
  await gate.reached;
  await logic.cleanup();
  gate.release();
  await deletion;
  expect(await titles()).toEqual([]);
  expect(cachedTitles()).toEqual([]);
  expect(paths.at(-1)).toBe("delete_view_with_ai");
});

it("removes one link from the cache when its removal ends after the page closes", async () => {
  const {
    logic,
    serverDb,
    sql,
    storage,
    cloud,
    firstUser,
    globalLogic,
    confirm,
  } = await setupViewsPage({ savedTitle: "Linked" });
  const view = logic.state.views[0]!;
  await sql.query(
    "insert into public.shared_resources (owner_user_id, resource_type, view_id, access_mode, public_token, public_token_hash, created_at) values ($1, 'view', $2, 'public_link', 'token-1', 'hash-1', '2026-01-01'), ($1, 'view', $2, 'public_link', 'token-2', 'hash-2', '2026-01-02')",
    [firstUser.id, view.id],
  );
  await logic.loadViews({ force: true });
  const link = logic.getSharingLinks(logic.state.views[0]!)[0]!;
  const reached = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const removeLink = await loadLinkRemoval(serverDb, firstUser.id);
  cloud.setMockResponse(
    "delete-shared-view-link",
    async (input: DeleteSharedViewLinkInput) => {
      const answer = await removeLink(input);
      reached.resolve();
      await release.promise;
      return answer;
    },
  );
  const removal = logic.deleteSharedViewLink(link);
  await confirm();
  await reached.promise;
  await logic.cleanup();
  release.resolve();
  await removal;
  const { rows } = await sql.query(
    "select public_token from public.shared_resources where view_id = $1",
    [view.id],
  );
  expect(rows).toEqual([{ public_token: "token-1" }]);
  const cached = globalLogic.plugins.views.state.views;
  expect(cached[0]?.sharing?.publicToken).toBe("token-1");
  // The same links as a new read gives.
  const { views } = await storage.views.listViews(firstUser.id);
  expect(cached[0]?.sharing).toEqual(views[0]?.sharing);
});
