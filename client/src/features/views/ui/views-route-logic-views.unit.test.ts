// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import type {
  CreateViewInput,
  UpdateViewInput,
  ViewEntity,
} from "@app/common/features/views/types";
import type { PublicUserProfile } from "@app/common/features/users/handlers/types";
import { buildView, setupViewsRouteLogicTest } from "./test-views-route-logic";

function profile(userId: string): PublicUserProfile {
  return { userId, name: `Name ${userId}` } as PublicUserProfile;
}

function grant(userId: string) {
  return {
    grantId: `grant-${userId}`,
    userId,
    role: "viewer" as const,
    name: null,
    profile: profile(userId),
  };
}

function savedView(view: CreateViewInput | UpdateViewInput, id: string) {
  return {
    id,
    userId: "user-1",
    title: view.title ?? "",
    description: view.description ?? "",
    favicon: view.favicon,
    scope: view.scope!,
    aiFilters: view.aiFilters ?? [],
    revision: 2,
    createdAt: "2026-12-21T08:00:00.000Z",
    updatedAt: "2026-12-21T08:00:00.000Z",
  } satisfies ViewEntity;
}

async function confirmDialog(logic: {
  plugins: {
    confirmation: { state: { request: unknown }; confirm: () => void };
  };
}) {
  await expect
    .poll(() => logic.plugins.confirmation.state.request)
    .not.toBeNull();
  logic.plugins.confirmation.confirm();
}

describe("ViewsRouteLogic initial state and load", () => {
  it("loads the views and caches the profiles of their owners and users", async () => {
    const views = [
      buildView("a", {
        ownerProfile: profile("owner-a"),
        sharing: {
          sharedResourceId: "shared-a",
          accessMode: "granted",
          grants: [grant("reader-1")],
          links: [
            {
              sharedResourceId: "link-a",
              accessMode: "public_link",
              createdAt: "2026-12-20T08:00:00.000Z",
              grants: [grant("reader-2"), grant("reader-1")],
            },
          ],
        },
      }),
      buildView("b", { ownerProfile: profile("owner-a") }),
    ];
    const { logic, cachedProfiles } = await setupViewsRouteLogicTest({
      views,
    });

    expect(logic.state).toEqual({
      loadState: "success",
      loadError: null,
      deleteViewState: "pristine",
      deleteViewError: null,
      deleteSharedViewLinkState: "pristine",
      deleteSharedViewLinkError: null,
      sharingIdentityState: "pristine",
      sharingIdentityError: null,
      copySharedLinkState: "pristine",
      copySharedLinkError: null,
      views,
      isCreateModalOpen: false,
      createState: "pristine",
      createError: null,
      createInitialSnapshot: null,
      titleDraft: "",
      descriptionDraft: "",
      faviconDraft: "",
      rulesExpression: null,
      rulesTextError: null,
      editingViewId: null,
      deletingViewId: null,
      isShareModalOpen: false,
      sharingViewId: null,
      shareAccessMode: "public_link",
      shareUrl: undefined,
      shareCreationState: "pristine",
      shareCreationError: null,
      isSharingViewPublic: false,
      sharePublicAccessState: "pristine",
      sharePublicAccessError: null,
      deletingSharedViewLinkId: null,
      copiedSharedViewLinkId: null,
      isShareDisplayNameGateOpen: false,
      faviconPickerTarget: null,
    });
    expect(cachedProfiles).toEqual([
      profile("owner-a"),
      profile("reader-1"),
      profile("reader-2"),
    ]);
  });

  it("releases the RPC for a replaced view read", async () => {
    const started = Promise.withResolvers<AbortSignal>();
    const pending = Promise.withResolvers<never>();
    let first = true;
    const { logic } = await setupViewsRouteLogicTest({
      readerViews: [],
      remote: {
        search: {
          async listViews(this: { rpcContext: { signal: AbortSignal } }) {
            if (!first) return { views: [], tagEntities: [] };
            first = false;
            started.resolve(this.rpcContext.signal);
            return pending.promise;
          },
        },
      },
    });
    const old = logic.loadViews({ force: true });
    const signal = await started.promise;
    await logic.loadViews({ force: true });
    try {
      expect(signal.aborted).toBe(true);
    } finally {
      pending.reject(new Error("Closed"));
      await old;
    }
  });

  it("loads the replacement without waiting for a stale request", async () => {
    const started = Promise.withResolvers<void>();
    const pending = Promise.withResolvers<never>();
    let first = true;
    const { logic, capturedErrors } = await setupViewsRouteLogicTest({
      readerViews: [],
      remote: {
        search: {
          listViews: async () => {
            if (first) {
              first = false;
              started.resolve();
              return pending.promise;
            }
            return { views: [buildView("current")], tagEntities: [] };
          },
        },
      },
    });

    const stale = logic.loadViews({ force: true });
    await started.promise;
    const replacement = logic.loadViews({ force: true });
    try {
      await expect
        .poll(() => logic.state.views.map((view) => view.id))
        .toEqual(["current"]);
    } finally {
      pending.reject(new Error("Old request failed"));
      await Promise.all([stale, replacement]);
    }
    expect(logic.state.loadState).toBe("success");
    expect(capturedErrors).toEqual([]);
  });

  it("loads the views of the new account when the account changes", async () => {
    let reads = 0;
    const { logic, globalReader, capturedErrors } =
      await setupViewsRouteLogicTest({
        readerViews: [],
        remote: {
          search: {
            listViews: async () => {
              if (++reads > 1)
                return { views: [buildView("new")], tagEntities: [] };
              Object.assign(globalReader.state, { user: { id: "user-2" } });
              return { views: [buildView("old")], tagEntities: [] };
            },
          },
        },
      });
    await logic.loadViews({ force: true });
    expect(logic.state.loadState).toBe("success");
    expect(logic.state.views.map((view) => view.id)).toEqual(["new"]);
    expect(capturedErrors).toEqual([]);
  });

  it("shows and reports a failed load", async () => {
    const { logic, capturedErrors } = await setupViewsRouteLogicTest({
      remote: {
        search: {
          listViews: async () => {
            throw new Error("Views are offline");
          },
        },
      },
    });

    expect(logic.state.loadState).toBe("error");
    expect(logic.state.loadError).toBe("Views are offline");
    await expect
      .poll(() => capturedErrors.map((event) => event.options?.context))
      .toEqual(["Views load failed"]);
  });
});

describe("ViewsRouteLogic view editor", () => {
  it.each([
    {
      label: "duplicate definitions",
      aiFilters: [
        { id: "ai-1", prompt: "a" },
        { id: "ai-1", prompt: "b" },
      ],
      ids: ["ai-1"],
      error:
        "This view has duplicate AI filter definitions. Remove and re-add the affected AI rule before saving.",
    },
    {
      label: "a missing reference",
      aiFilters: [],
      ids: [" "],
      error:
        "This view has an AI rule with a missing reference. Remove and re-add that AI rule before saving.",
    },
    {
      label: "the same reference twice",
      aiFilters: [{ id: "ai-1", prompt: "a" }],
      ids: ["ai-1", "ai-1"],
      error:
        "This view references the same AI filter more than once. Remove the duplicate AI rule before saving.",
    },
    {
      label: "a missing definition",
      aiFilters: [],
      ids: ["ai-2"],
      error:
        'AI filter "ai-2" is missing its definition. Remove and re-add that AI rule before saving.',
    },
    {
      label: "a blank prompt",
      aiFilters: [{ id: "ai-3", prompt: "  " }],
      ids: ["ai-3"],
      error:
        'AI filter "ai-3" has a blank prompt. Enter a prompt or remove the AI rule before saving.',
    },
    {
      label: "valid AI rules",
      aiFilters: [{ id: "ai-4", prompt: "Long reads" }],
      ids: ["ai-4"],
      error: null,
    },
  ])("shows the AI rule problem of a view with $label", async (example) => {
    const { logic } = await setupViewsRouteLogicTest();
    const view = buildView("a", {
      aiFilters: example.aiFilters,
      scope: {
        version: 1,
        expression: {
          type: "group",
          operator: "AND",
          children: example.ids.map((aiFilterId) => ({
            type: "aiFilter" as const,
            aiFilterId,
          })),
        },
      },
    });

    logic.openEditModal(view);

    expect(logic.state.createError).toBe(example.error);
    expect(logic.state.editingViewId).toBe("a");
  });

  it("finishes one submitted create without closing a new editor after restart", async () => {
    const started = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const saved: string[] = [];
    const { logic, cachedViews } = await setupViewsRouteLogicTest({
      readerViews: [],
      remote: {
        search: {
          createView: async (input) => {
            started.resolve();
            await release.promise;
            saved.push(input.title);
            return { view: savedView(input, "created") };
          },
        },
      },
    });
    logic.openCreateModal({ titleDraft: "First" });
    const save = logic.createView();
    await started.promise;
    await logic.createView();
    await logic.cleanup();
    await logic.initialize();
    logic.openCreateModal({ titleDraft: "Second" });
    release.resolve();
    await save;
    expect(saved).toEqual(["First"]);
    expect(cachedViews.at(-1)?.map((view) => view.id)).toEqual(["created"]);
    expect(logic.state.titleDraft).toBe("Second");
    expect(logic.state.isCreateModalOpen).toBe(true);
  });

  it("creates a library view with the rules and puts it first", async () => {
    const created: CreateViewInput[] = [];
    const { logic, cachedViews } = await setupViewsRouteLogicTest({
      views: [buildView("old")],
      remote: {
        search: {
          createView: async (input) => {
            created.push(input);
            return { view: savedView(input, "new") };
          },
        },
      },
    });
    logic.openCreateModal({ titleDraft: "  Reading  ", queryDraft: "llm" });
    logic.setDescriptionDraft("  Papers ");

    await logic.createView();

    expect(created).toEqual([
      {
        title: "Reading",
        description: "Papers",
        favicon: "",
        scope: {
          version: 1,
          expression: {
            type: "group",
            operator: "AND",
            children: [{ type: "library" }, { type: "query", text: "llm" }],
          },
          defaults: { sortBy: "date-desc" },
        },
        aiFilters: [],
      },
    ]);
    expect(logic.state.views.map((view) => view.id)).toEqual(["new", "old"]);
    expect(logic.state.views[0]).toMatchObject({
      accessRole: "owner",
      access: { ownerUserId: "user-1", writeUserIds: [], readUserIds: [] },
    });
    expect(cachedViews.at(-1)).toEqual(logic.state.views);
    expect(logic.state).toMatchObject({
      isCreateModalOpen: false,
      createState: "success",
      titleDraft: "",
      rulesExpression: null,
    });
  });

  it("runs the waiting open request for the view that the save creates", async () => {
    const handled: unknown[] = [];
    const openRequest = {
      viewAction: { id: 1, type: "share" as const, viewId: "new" },
    };
    const { logic } = await setupViewsRouteLogicTest({
      remote: {
        search: {
          createView: async (input) => ({ view: savedView(input, "new") }),
        },
      },
      inputs: {
        openRequest,
        onOpenRequestHandled: (request) => handled.push(request),
      },
    });
    expect(logic.state.sharingViewId).toBeNull();
    logic.openCreateModal({ titleDraft: "Reading" });

    await logic.createView();

    expect(logic.state.sharingViewId).toBe("new");
    expect(handled).toEqual([openRequest]);
  });

  it("creates a view of the whole library without rules", async () => {
    const created: CreateViewInput[] = [];
    const { logic } = await setupViewsRouteLogicTest({
      remote: {
        search: {
          createView: async (input) => {
            created.push(input);
            return { view: savedView(input, "new") };
          },
        },
      },
    });
    logic.openCreateModal({ titleDraft: "All" });

    await logic.createView();

    expect(created[0]?.scope).toEqual({
      version: 1,
      expression: { type: "library" },
      defaults: { sortBy: "date-desc" },
    });
  });

  it("updates the edited view in its place and keeps its sharing", async () => {
    const updates: UpdateViewInput[] = [];
    const sharing = {
      sharedResourceId: "shared-b",
      accessMode: "public_link" as const,
      grants: [],
    };
    const { logic } = await setupViewsRouteLogicTest({
      views: [
        buildView("a"),
        buildView("b", { sharing, accessRole: "writer" }),
        buildView("c"),
      ],
      remote: {
        search: {
          updateView: async (input) => {
            updates.push(input);
            return { view: savedView(input, input.viewId) };
          },
        },
      },
    });
    logic.openEditModal(logic.state.views[1]!);
    logic.setTitleDraft("Renamed");

    await logic.createView();

    expect(updates).toEqual([
      expect.objectContaining({ viewId: "b", title: "Renamed" }),
    ]);
    expect(logic.state.views.map((view) => view.id)).toEqual(["a", "b", "c"]);
    expect(logic.state.views[1]).toMatchObject({
      title: "Renamed",
      accessRole: "writer",
      sharing,
    });
  });

  it("does not save a view without a title or with broken rule text", async () => {
    const { logic } = await setupViewsRouteLogicTest();
    logic.openCreateModal({ titleDraft: "  " });

    await logic.createView();
    expect(logic.state.createError).toBe("Title is required");

    logic.setTitleDraft("Reading");
    logic.setRulesTextError("Unknown operator");
    await logic.createView();
    expect(logic.state).toMatchObject({
      createState: "error",
      createError: "Fix the rule text before saving.",
    });
  });

  it("shows the error of a failed save", async () => {
    const { logic } = await setupViewsRouteLogicTest({
      remote: {
        search: {
          createView: async () => {
            throw "offline";
          },
        },
      },
    });
    logic.openCreateModal({ titleDraft: "Reading" });

    await logic.createView();

    expect(logic.state).toMatchObject({
      createState: "error",
      createError: "Something went wrong",
      isCreateModalOpen: true,
    });
  });
});

describe("ViewsRouteLogic view deletion", () => {
  it("clears the deleting mark when the route restarts during the write", async () => {
    const started = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const { logic, cachedViews } = await setupViewsRouteLogicTest({
      readerViews: [buildView("a")],
      remote: {
        search: {
          deleteView: async () => {
            started.resolve();
            await release.promise;
            return { success: true };
          },
        },
      },
    });
    const deletion = logic.deleteView(logic.state.views[0]!);
    await confirmDialog(logic);
    await started.promise;
    await logic.cleanup();
    await logic.initialize();
    expect(logic.state.deletingViewId).toBe("a");
    release.resolve();
    await deletion;
    expect(logic.state.deletingViewId).toBeNull();
    expect(logic.state.views).toEqual([]);
    expect(cachedViews.at(-1)).toEqual([]);
  });

  it("deletes a confirmed view, closes the editor and loads the views again", async () => {
    const deleted: unknown[] = [];
    let views = [buildView("a"), buildView("b")];
    const { logic } = await setupViewsRouteLogicTest({
      remote: {
        search: {
          listViews: async () => ({ views, tagEntities: [] }),
          deleteView: async (input) => {
            deleted.push(input);
            views = views.filter((view) => view.id !== input.viewId);
            return { success: true };
          },
        },
      },
    });
    logic.openEditModal(logic.state.views[0]!);

    const deletion = logic.deleteEditingView();
    await confirmDialog(logic);
    expect(logic.state.deletingViewId).toBe("a");
    await deletion;

    expect(deleted).toEqual([{ viewId: "a" }]);
    expect(logic.state).toMatchObject({
      deletingViewId: null,
      deleteViewState: "success",
      isCreateModalOpen: false,
    });
    expect(logic.state.views.map((view) => view.id)).toEqual(["b"]);
  });

  it("deletes nothing when the user cancels", async () => {
    const deleted: unknown[] = [];
    const { logic } = await setupViewsRouteLogicTest({
      views: [buildView("a")],
      remote: {
        search: {
          deleteView: async (input) => {
            deleted.push(input);
            return { success: true };
          },
        },
      },
    });

    const deletion = logic.deleteView(logic.state.views[0]!);
    await expect
      .poll(() => logic.plugins.confirmation.state.request)
      .not.toBeNull();
    logic.plugins.confirmation.cancel();
    await deletion;

    expect(deleted).toEqual([]);
    expect(logic.state.deletingViewId).toBeNull();
  });

  it("shows and reports a failed deletion", async () => {
    const { logic, capturedErrors } = await setupViewsRouteLogicTest({
      views: [buildView("a")],
      remote: {
        search: {
          deleteView: async () => {
            throw new Error("Deletion is locked");
          },
        },
      },
    });

    const deletion = logic.deleteView(logic.state.views[0]!);
    await confirmDialog(logic);
    await deletion;

    expect(logic.state).toMatchObject({
      deletingViewId: null,
      deleteViewState: "error",
      deleteViewError: "Deletion is locked",
      createError: "Deletion is locked",
    });
    await expect
      .poll(() => capturedErrors.map((event) => event.options?.context))
      .toEqual(["View deletion failed"]);
  });
});
