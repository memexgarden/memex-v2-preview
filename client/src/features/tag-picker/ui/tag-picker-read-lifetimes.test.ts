import { expect, it, onTestFinished, vi } from "vitest";
import type { ListViewsInput } from "@app/common/features/views/types";
import type { RemoteClient } from "@/features/web-extension-rpc/utils/web-extension-rpc";
import {
  createServerStorage,
  setupSharedReadApp,
} from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import type { TagPickerBackgroundRemoteInterface } from "../types";
import { TagPickerLogic } from "./tag-picker-logic";
import type { TagPickerLogicProps } from "./tag-picker-logic-types";

/** A tag picker with the real background modules, storage and database. */
async function setupPicker(options?: {
  inputs?: Partial<TagPickerLogicProps>;
  /** Changes the application before the picker starts. */
  before?: (app: Awaited<ReturnType<typeof setupSharedReadApp>>) => unknown;
  deps?: (app: Awaited<ReturnType<typeof setupSharedReadApp>>) => object;
}) {
  const app = await setupSharedReadApp();
  const addTag = async (user: { id: string }, name: string) => {
    const { rows } = await app.sql.query<{ id: string }>(
      "insert into public.user_tags (user_id, name) values ($1, $2) returning id",
      [user.id, name],
    );
    return rows[0]!.id;
  };
  await options?.before?.(app);
  const events = { emitDetached: vi.fn() };
  const logic = new TagPickerLogic({
    services: app.uiServices,
    storage: app.storage,
    bgModules: app.bgModules,
    globalLogic: app.globalLogic,
    ...options?.deps?.(app),
    initialInputs: { events, ...options?.inputs },
  } as unknown as ConstructorParameters<typeof TagPickerLogic>[0]);
  onTestFinished(() => logic.cleanup());
  const useSecondAccount = async () => {
    await app.switchTo(app.second);
    app.globalLogic.acceptAuthenticatedUser(app.secondUser);
  };
  return { ...app, logic, events, addTag, useSecondAccount };
}

it("shows the tags of the new account when the account changes during a search", async () => {
  const picker = await setupPicker();
  const { logic, holdNext, firstUser, secondUser } = picker;
  await logic.initialize();
  const oldTag = await picker.addTag(firstUser, "shared name old");
  const newTag = await picker.addTag(secondUser, "shared name new");
  const gate = holdNext("search_user_tags");
  logic.setQuery("shared");
  await gate.reached;
  await picker.useSecondAccount();
  gate.release();
  await expect.poll(() => logic.state.serverTagIds).toEqual([newTag]);
  expect(logic.state.serverTagsLoadState).toBe("success");
  expect(picker.globalLogic.plugins.tags.state.tagEntities).not.toHaveProperty(
    oldTag,
  );
});

it("gives no tags of the old account when the account changes during their load", async () => {
  const picker = await setupPicker();
  const { tags } = picker.globalLogic.plugins;
  const id = await picker.addTag(picker.firstUser, "old");
  const read = picker.holdNext("user_tags");
  const loading = tags.ensureTagEntitiesLoaded([id]);
  await read.reached;
  await picker.useSecondAccount();
  read.release();
  expect(await loading).toEqual([]);
  expect(tags.state.tagEntities).not.toHaveProperty(id);
});

it("shows the tags when the folder load fails first", async () => {
  const picker = await setupPicker();
  const { logic, holdNext, firstUser } = picker;
  const id = await picker.addTag(firstUser, "abacus");
  const folders = holdNext("list_library_resources");
  const tags = holdNext("search_user_tags");
  const start = logic.initialize();
  await Promise.all([folders.reached, tags.reached]);
  folders.fail(new Error("Folders unavailable"));
  await new Promise((resolve) => setTimeout(resolve, 50));
  tags.release();
  await start;
  await expect.poll(() => logic.state.loadState).toBe("error");
  expect(logic.state.serverTagsLoadState).toBe("success");
  expect(logic.state.serverTagIds).toEqual([id]);
});

it("drops the failure of an old search while the next query waits", async () => {
  const picker = await setupPicker();
  const { logic, holdNext, firstUser, events, capturedErrors } = picker;
  const id = await picker.addTag(firstUser, "abacus");
  await logic.initialize();
  const gate = holdNext("search_user_tags");
  logic.setQuery("a");
  await gate.reached;
  logic.setQuery("ab");
  gate.fail(new Error("Old search failed"));
  await expect.poll(() => logic.state.serverTagsLoadState).toBe("success");
  expect(logic.state.serverTagIds).toEqual([id]);
  expect(events.emitDetached).not.toHaveBeenCalled();
  expect(capturedErrors).toEqual([]);
});

it("stops a tag search before the account lookup can start a database read", async () => {
  const { services, bgModules, paths, capturedErrors } = await setupPicker();
  const lookup = Promise.withResolvers<void>();
  const started = Promise.withResolvers<void>();
  const readUser = services.auth.getCurrentUser;
  services.auth.getCurrentUser = async () => {
    started.resolve();
    await lookup.promise;
    return readUser();
  };
  const caller = new AbortController();
  const tagPicker =
    bgModules.tagPicker as RemoteClient<TagPickerBackgroundRemoteInterface>;
  const search = tagPicker({ signal: caller.signal }).searchUserTags({
    query: "old",
  });
  await started.promise;
  caller.abort();
  await expect(search).rejects.toBe(caller.signal.reason);
  lookup.resolve();
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(paths).not.toContain("search_user_tags");
  expect(capturedErrors).toEqual([]);
});

it("loads the views of the new account when the account changes during the load", async () => {
  const picker = await setupPicker({ inputs: { showListModeToggle: true } });
  const { logic, holdNext, storage, globalLogic, secondUser } = picker;
  await storage.views.createView(picker.firstUser.id, {
    title: "First account",
    scope: { version: 1, expression: { type: "library" } },
  });
  // The switch starts the load, so the view must be there before it.
  await createServerStorage().views.createView(secondUser.id, {
    title: "Second account",
    scope: { version: 1, expression: { type: "library" } },
  });
  const gate = holdNext("list_library_resources");
  const start = logic.initialize();
  await gate.reached;
  await picker.useSecondAccount();
  gate.release();
  await start;
  await expect.poll(() => logic.state.viewLoadState).toBe("success");
  await expect
    .poll(() => globalLogic.plugins.views.state.views.map((view) => view.title))
    .toEqual(["Second account"]);
});

it("shows and reports a failed read of the picker preferences", async () => {
  const { logic, events, capturedErrors, webExtAPIs } = await setupPicker({
    inputs: { showListModeToggle: true },
  });
  vi.spyOn(webExtAPIs.storage.local, "get").mockRejectedValue(
    new Error("Storage unavailable"),
  );
  await logic.initialize();
  await expect.poll(() => logic.state.preferencesState).toBe("error");
  expect(events.emitDetached).toHaveBeenCalledWith({
    type: "showError",
    errorCategory: "yellow",
    message: "Could not load tag picker preferences",
  });
  expect(capturedErrors).toContainEqual(
    expect.objectContaining({
      type: "captureError",
      options: {
        context: "Failed to load tag picker preferences",
        errorClass: "yellow",
      },
    }),
  );
});

it("keeps the search module as the receiver when it lists the views", async () => {
  const title = "Listed by the module";
  const { logic } = await setupPicker({
    inputs: { showListModeToggle: true },
    before: async ({ storage, firstUser }) => {
      await storage.views.createView(firstUser.id, {
        title,
        scope: { version: 1, expression: { type: "library" } },
      });
    },
    // A host without the shared view cache gives the background module directly.
    deps: ({ globalLogic, bgModules, modules }) => ({
      bgModules: {
        tagPicker: bgModules.tagPicker,
        pageInteractions: bgModules.pageInteractions,
        errorHandling: bgModules.errorHandling,
        search: {
          module: modules.search,
          listViews(input: ListViewsInput) {
            return this.module.listViews(input);
          },
        },
      },
      globalLogic: Object.create(globalLogic, {
        plugins: {
          value: {
            tags: globalLogic.plugins.tags,
            views: { state: { views: [] } },
          },
        },
      }),
    }),
  });
  await logic.initialize();
  await expect.poll(() => logic.state.viewLoadState).toBe("success");
  expect(logic.state.views.map((view) => view.title)).toEqual([title]);
});
