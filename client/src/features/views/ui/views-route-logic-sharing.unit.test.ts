// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import type {
  ShareViewInput,
  ShareViewOutput,
  ViewSharingLinkListItem,
} from "@app/common/features/views/types";
import type { PublicUserProfile } from "@app/common/features/users/handlers/types";
import { buildSharedViewPath } from "@app/common/features/core/utils/content/shared-link-url";
import { getMemexUrl } from "@/features/core/utils/memex-url-utils";
import { buildView, setupViewsRouteLogicTest } from "./test-views-route-logic";

const viewUrl = (viewId: string, inviteToken?: string) =>
  getMemexUrl(buildSharedViewPath({ viewId, inviteToken }));

function link(id: string, publicToken?: string): ViewSharingLinkListItem {
  return {
    sharedResourceId: id,
    accessMode: "public_link",
    publicToken,
    createdAt: "2026-12-20T08:00:00.000Z",
    grants: [],
  };
}

function shareView(
  output: ShareViewOutput = {
    sharedResourceId: "link-new",
    accessMode: "public_link_contribute",
    publicToken: "token-new",
  },
) {
  const calls: ShareViewInput[] = [];
  return {
    calls,
    shareView: async (input: ShareViewInput) => {
      calls.push(input);
      return output;
    },
  };
}

describe("ViewsRouteLogic share link creation", () => {
  it("creates, lists and copies a link of the shared view", async () => {
    const share = shareView();
    const { logic, copied, cachedViews } = await setupViewsRouteLogicTest({
      user: { id: "user-1", name: "Reader" },
      views: [
        buildView("a", {
          sharing: {
            sharedResourceId: "shared-a",
            accessMode: "granted",
            grants: [],
            links: [link("link-old", "token-old")],
          },
        }),
        buildView("b"),
      ],
      remote: { search: { shareView: share.shareView } },
    });
    logic.openShareModal(logic.state.views[0]!);
    logic.setShareAccessMode("public_link_contribute");

    await logic.createSharedViewLinkWithDisplayNameGate();

    expect(share.calls).toEqual([
      {
        viewId: "a",
        accessMode: "public_link_contribute",
        title: "View a",
        description: "About a",
      },
    ]);
    expect(copied).toEqual([viewUrl("a", "token-new")]);
    expect(logic.state).toMatchObject({
      shareUrl: viewUrl("a", "token-new"),
      shareCreationState: "success",
      copiedSharedViewLinkId: "created-link",
    });
    expect(
      logic.getSharingLinks().map((item) => item.sharedResourceId),
    ).toEqual(["link-new", "link-old"]);
    expect(logic.state.views[1]?.sharing).toBeUndefined();
    expect(cachedViews.at(-1)).toEqual(logic.state.views);
  });

  it("starts the sharing of a view that had none", async () => {
    const { logic } = await setupViewsRouteLogicTest({
      views: [buildView("a")],
      remote: { search: { shareView: shareView().shareView } },
    });
    logic.openShareModal(logic.state.views[0]!);

    await logic.createSharedViewLink();

    expect(logic.state.views[0]?.sharing).toEqual({
      sharedResourceId: "link-new",
      accessMode: "public_link_contribute",
      publicToken: "token-new",
      grants: [],
      links: [
        expect.objectContaining({
          sharedResourceId: "link-new",
          publicToken: "token-new",
        }),
      ],
    });
  });

  it("adds the new link to the views of the reader cache", async () => {
    const listViews = async () => {
      throw new Error("The cache has the views");
    };
    const { logic, cachedViews } = await setupViewsRouteLogicTest({
      readerViews: [buildView("a"), buildView("b")],
      remote: { search: { listViews, shareView: shareView().shareView } },
    });
    logic.openShareModal(logic.state.views[0]!);

    await logic.createSharedViewLink();

    expect(cachedViews).toHaveLength(1);
    expect(
      cachedViews[0]?.map((view) => view.sharing?.links?.length ?? 0),
    ).toEqual([1, 0]);
    expect(logic.getSharingLinks()).toHaveLength(1);
  });

  it("shows the link without the copied mark when the copy fails", async () => {
    const { logic } = await setupViewsRouteLogicTest({
      views: [buildView("a")],
      remote: { search: { shareView: shareView().shareView } },
      copyText: async () => {
        throw new Error("No clipboard");
      },
    });
    logic.openShareModal(logic.state.views[0]!);

    await logic.createSharedViewLink();

    expect(logic.state).toMatchObject({
      shareUrl: viewUrl("a", "token-new"),
      copiedSharedViewLinkId: null,
    });
  });

  it("shows and reports a link without a public token", async () => {
    const { logic, capturedErrors } = await setupViewsRouteLogicTest({
      views: [buildView("a")],
      remote: {
        search: {
          shareView: shareView({
            sharedResourceId: "link-new",
            accessMode: "public_link",
          }).shareView,
        },
      },
    });
    logic.openShareModal(logic.state.views[0]!);

    await logic.createSharedViewLink();

    expect(logic.state).toMatchObject({
      shareCreationState: "error",
      shareCreationError: "Shared view did not return a public token",
    });
    await expect
      .poll(() => capturedErrors.map((event) => event.options?.context))
      .toEqual(["views:create-share-link"]);
  });

  it("tells the user about a failed link after the share modal closed", async () => {
    const answer = Promise.withResolvers<ShareViewOutput>();
    const { logic, emitted } = await setupViewsRouteLogicTest({
      views: [buildView("a")],
      remote: { search: { shareView: () => answer.promise } },
    });
    logic.openShareModal(logic.state.views[0]!);

    const creation = logic.createSharedViewLink();
    logic.closeShareModal();
    answer.reject(new Error("Sharing is off"));
    await creation;

    expect(emitted).toEqual([
      {
        type: "showError",
        errorCategory: "red",
        message: "Could not create the View link: Sharing is off",
      },
    ]);
    expect(logic.state.shareCreationError).toBeNull();
  });

  it("does not show the link of an earlier share modal", async () => {
    const answer = Promise.withResolvers<ShareViewOutput>();
    const { logic, copied } = await setupViewsRouteLogicTest({
      views: [buildView("a")],
      remote: { search: { shareView: () => answer.promise } },
    });
    logic.openShareModal(logic.state.views[0]!);

    const creation = logic.createSharedViewLink();
    logic.openShareModal(logic.state.views[0]!);
    answer.resolve({
      sharedResourceId: "link-new",
      accessMode: "public_link",
      publicToken: "token-new",
    });
    await creation;

    expect(copied).toEqual([viewUrl("a", "token-new")]);
    expect(logic.state.shareUrl).toBeUndefined();
    expect(logic.state.copiedSharedViewLinkId).toBeNull();
    expect(logic.getSharingLinks()).toHaveLength(1);
  });

  it("does nothing without a shared view", async () => {
    const share = shareView();
    const { logic } = await setupViewsRouteLogicTest({
      remote: { search: { shareView: share.shareView } },
    });

    await logic.createSharedViewLink();

    expect(share.calls).toEqual([]);
  });
});

describe("ViewsRouteLogic sharing display name", () => {
  it("asks for a display name when the profile has none", async () => {
    const share = shareView();
    const { logic, cachedProfiles } = await setupViewsRouteLogicTest({
      views: [buildView("a")],
      user: { id: "user-1", name: " " },
      hydrateCurrentUserPublicProfile: async () =>
        ({ userId: "user-1", name: "" }) as PublicUserProfile,
      remote: { search: { shareView: share.shareView } },
    });
    logic.openShareModal(logic.state.views[0]!);

    await logic.createSharedViewLinkWithDisplayNameGate();

    expect(share.calls).toEqual([]);
    expect(cachedProfiles).toEqual([{ userId: "user-1", name: "" }]);
    expect(logic.state).toMatchObject({
      isShareDisplayNameGateOpen: true,
      shareCreationState: "pristine",
      sharingIdentityState: "success",
    });

    await logic.createSharedViewLinkAfterDisplayNameGate();
    expect(logic.state.isShareDisplayNameGateOpen).toBe(false);
    expect(share.calls).toHaveLength(1);
  });

  it("uses the name of the cached public profile", async () => {
    const share = shareView();
    const { logic } = await setupViewsRouteLogicTest({
      views: [buildView("a")],
      user: { id: "user-1", name: null },
      publicUserProfilesById: {
        "user-1": { userId: "user-1", name: "Cached" } as PublicUserProfile,
      },
      remote: { search: { shareView: share.shareView } },
    });
    logic.openShareModal(logic.state.views[0]!);

    await logic.createSharedViewLinkWithDisplayNameGate();

    expect(share.calls).toHaveLength(1);
    expect(logic.state.sharingIdentityState).toBe("pristine");
  });

  it("creates the link when the fetched public profile has a name", async () => {
    const share = shareView();
    const { logic, cachedProfiles } = await setupViewsRouteLogicTest({
      views: [buildView("a")],
      user: { id: "user-1", name: null },
      remote: {
        search: { shareView: share.shareView },
        userProfile: {
          fetchCurrentPublicProfile: async () =>
            ({ userId: "user-1", name: " Fetched " }) as PublicUserProfile,
        },
      },
    });
    logic.openShareModal(logic.state.views[0]!);

    await logic.createSharedViewLinkWithDisplayNameGate();

    expect(cachedProfiles).toEqual([{ userId: "user-1", name: " Fetched " }]);
    expect(share.calls).toHaveLength(1);
    expect(logic.state.isShareDisplayNameGateOpen).toBe(false);
  });

  it("needs no display name without a signed-in user", async () => {
    const share = shareView();
    const { logic } = await setupViewsRouteLogicTest({
      views: [buildView("a")],
      user: null,
      remote: { search: { shareView: share.shareView } },
    });
    logic.openShareModal(logic.state.views[0]!);

    await logic.createSharedViewLinkWithDisplayNameGate();

    expect(share.calls).toHaveLength(1);
  });
});

describe("ViewsRouteLogic access without a key", () => {
  it("finishes the submitted access change and reloads a restarted route", async () => {
    const started = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    let writes = 0;
    let reads = 0;
    const { logic } = await setupViewsRouteLogicTest({
      readerViews: [buildView("a")],
      remote: {
        search: {
          listViews: async () => {
            reads++;
            return { views: [buildView("a")], tagEntities: [] };
          },
        },
        libraryResources: {
          setViewPublic: async (input) => {
            started.resolve();
            await release.promise;
            writes++;
            return input;
          },
        },
      },
    });
    logic.openShareModal(logic.state.views[0]!);
    const save = logic.setSharingViewPublic(true);
    await started.promise;
    await logic.cleanup();
    await logic.initialize();
    release.resolve();
    await save;
    expect(writes).toBe(1);
    expect(reads).toBe(1);
    expect(logic.state.views.map((view) => view.id)).toEqual(["a"]);
  });

  it("turns access without a key on and loads the views again", async () => {
    const calls: unknown[] = [];
    let listCount = 0;
    const { logic } = await setupViewsRouteLogicTest({
      remote: {
        search: {
          listViews: async () => {
            listCount += 1;
            return { views: [buildView("a")], tagEntities: [] };
          },
        },
        libraryResources: {
          setViewPublic: async (input) => {
            calls.push(input);
            return {} as never;
          },
        },
      },
    });
    logic.openShareModal(logic.state.views[0]!);

    await logic.setSharingViewPublic(true);

    expect(calls).toEqual([{ viewId: "a", isPublic: true }]);
    expect(listCount).toBe(2);
    expect(logic.state).toMatchObject({
      isSharingViewPublic: true,
      sharePublicAccessState: "success",
    });
    expect(logic.getSharingViewKeylessUrl()).toBe(viewUrl("a"));
  });

  it("moves the switch back and reports a failed change", async () => {
    const { logic, capturedErrors } = await setupViewsRouteLogicTest({
      views: [buildView("a", { sharing: undefined })],
      remote: {
        libraryResources: {
          setViewPublic: async () => {
            throw new Error("Not allowed");
          },
        },
      },
    });
    logic.openShareModal(logic.state.views[0]!);

    await logic.setSharingViewPublic(true);

    expect(logic.state).toMatchObject({
      isSharingViewPublic: false,
      sharePublicAccessState: "error",
      sharePublicAccessError: "Not allowed",
    });
    await expect
      .poll(() => capturedErrors.map((event) => event.options?.context))
      .toEqual(["View access without a key update failed"]);
  });

  it("changes nothing for a view that the user does not own", async () => {
    const calls: unknown[] = [];
    const { logic } = await setupViewsRouteLogicTest({
      views: [buildView("a", { accessRole: "writer" })],
      remote: {
        libraryResources: {
          setViewPublic: async (input) => {
            calls.push(input);
            return {} as never;
          },
        },
      },
    });
    logic.openShareModal(logic.state.views[0]!);

    await logic.setSharingViewPublic(true);

    expect(calls).toEqual([]);
    expect(logic.state.isSharingViewPublic).toBe(false);
  });
});

describe("ViewsRouteLogic share link removal and copy", () => {
  it("removes a confirmed link and loads the views again", async () => {
    const deleted: unknown[] = [];
    let listCount = 0;
    const { logic } = await setupViewsRouteLogicTest({
      remote: {
        search: {
          listViews: async () => {
            listCount += 1;
            return { views: [buildView("a")], tagEntities: [] };
          },
          deleteSharedViewLink: async (input) => {
            deleted.push(input);
            return { success: true };
          },
        },
      },
    });

    const removal = logic.deleteSharedViewLink(link("link-1", "token-1"));
    await expect
      .poll(() => logic.plugins.confirmation.state.request)
      .not.toBeNull();
    logic.plugins.confirmation.confirm();
    await expect
      .poll(() => logic.state.deletingSharedViewLinkId)
      .toBe("link-1");
    await removal;

    expect(deleted).toEqual([{ sharedResourceId: "link-1" }]);
    expect(listCount).toBe(2);
    expect(logic.state).toMatchObject({
      deletingSharedViewLinkId: null,
      deleteSharedViewLinkState: "success",
    });
  });

  it("shows the error of a failed link removal", async () => {
    const { logic } = await setupViewsRouteLogicTest({
      remote: {
        search: {
          deleteSharedViewLink: async () => {
            throw "offline";
          },
        },
      },
    });

    const removal = logic.deleteSharedViewLink(link("link-1", "token-1"));
    await expect
      .poll(() => logic.plugins.confirmation.state.request)
      .not.toBeNull();
    logic.plugins.confirmation.confirm();
    await removal;

    expect(logic.state).toMatchObject({
      deletingSharedViewLinkId: null,
      shareCreationError: "Something went wrong",
      deleteSharedViewLinkState: "error",
    });
  });

  it("copies an existing link of the shared view", async () => {
    const { logic, copied } = await setupViewsRouteLogicTest({
      views: [buildView("a")],
    });
    logic.openShareModal(logic.state.views[0]!);

    logic.copyExistingSharedViewLink(link("link-1", "token-1"));
    logic.copyExistingSharedViewLink(link("link-2"));
    await expect.poll(() => logic.state.copiedSharedViewLinkId).toBe("link-1");

    expect(copied).toEqual([viewUrl("a", "token-1")]);
  });

  it("describes the shared view for the share link", async () => {
    const { logic } = await setupViewsRouteLogicTest({
      views: [
        buildView("a", {
          scope: {
            version: 1,
            expression: {
              type: "group",
              operator: "AND",
              children: [
                { type: "library" },
                { type: "query", text: "llm" },
                { type: "query", text: "agents" },
                { type: "tag", tagId: "tag-1" },
                { type: "tag", tagId: "tag-1" },
                { type: "contentType", contentType: "pdf" },
                { type: "time", field: "contentCreatedAt", start: 1, end: 2 },
                { type: "aiFilter", aiFilterId: "ai-1" },
                { type: "not", child: { type: "tag", tagId: "tag-2" } },
              ],
            },
            defaults: { sortBy: "date-asc" },
          },
        }),
      ],
    });
    expect(logic.getSharingDefinition()).toEqual({ sortBy: "date-desc" });

    logic.openShareModal(logic.state.views[0]!);

    expect(logic.getSharingDefinition()).toEqual({
      sortBy: "date-asc",
      query: "llm agents",
      tag_ids: ["tag-1"],
      contentTypes: ["pdf"],
      timeRange: { start: 1, end: 2 },
    });
  });
});
