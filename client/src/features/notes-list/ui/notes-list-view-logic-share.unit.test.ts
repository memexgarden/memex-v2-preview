// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import type {
  SharedLibraryEntryLinkListItem,
  SharedResourceGrantListItem,
} from "@app/common/features/sharing/types";
import type { NotesListViewLogic } from "../notes-list-view-logic";
import {
  buildShareLink,
  setupNotesListViewLogicTest,
} from "./test-notes-list-view-logic";
import { setupNotesShareTest } from "./test-notes-share";

type ShareParams<Method extends keyof NotesListViewLogic> =
  NotesListViewLogic[Method] extends (params: infer Params) => unknown
    ? Params
    : never;

const permissionOf = (
  accessMode: SharedLibraryEntryLinkListItem["accessMode"],
) => (accessMode === "granted" ? "invite_required" : "collaborate");

function grant(userId: string): SharedResourceGrantListItem {
  return { grantId: `grant-${userId}`, userId, role: "viewer", name: userId };
}

function ensureParams(
  overrides: Partial<ShareParams<"ensureViewerShareLink">> = {},
) {
  const calls: string[] = [];
  const params: ShareParams<"ensureViewerShareLink"> = {
    buildEnsureInput: () => ({ contentId: "content-1" }) as never,
    search: {
      ensureSharedLibraryEntryLink: async (input) => {
        calls.push(`ensure:${(input as { contentId: string }).contentId}`);
        return buildShareLink({ accessMode: "granted" });
      },
    },
    getLinkPermissionFromAccessMode: permissionOf,
    refreshSharedNoteSourcesForCurrentContent: async () => {
      calls.push("refresh");
    },
    loadShareGrants: async (sharedResourceId) => {
      calls.push(`grants:${sharedResourceId}`);
    },
    ...overrides,
  };
  return { params, calls };
}

function copyParams(
  overrides: Partial<ShareParams<"copyShareInviteLink">> = {},
) {
  const copied: string[] = [];
  const invites: unknown[] = [];
  const params: ShareParams<"copyShareInviteLink"> = {
    permission: "collaborate",
    sharePermission: "invite_required",
    saveShareTitle: async () => buildShareLink(),
    search: {
      createSharedLibraryEntryInvite: async (input) => {
        invites.push(input);
        return { inviteId: "invite-1" } as never;
      },
    },
    clipboard: {
      copyText: async (text) => {
        copied.push(text);
      },
    },
    buildSharedResourceInviteUrl: (inviteId) => `invite:${inviteId}`,
    buildPublicShareUrl: (link) => `public:${link.publicToken}`,
    ...overrides,
  };
  return { params, copied, invites };
}

/** A view that shows these users of its link. */
async function setupSharedUsers(...userIds: string[]) {
  const { share, view } = await setupNotesShareTest({
    search: {
      listSharedResourceGrants: async () => ({ grants: userIds.map(grant) }),
    },
  });
  await share.ensureViewerShareLink();
  await expect.poll(() => view.state.shareGrants).toHaveLength(userIds.length);
  return { logic: view };
}

describe("NotesListViewLogic share link", () => {
  it("shows the viewer link that it ensures and loads its users", async () => {
    const { logic } = await setupNotesListViewLogicTest();
    const { params, calls } = ensureParams();

    const link = await logic.ensureViewerShareLink(params);

    expect(link).toEqual(buildShareLink({ accessMode: "granted" }));
    expect(calls).toEqual(["ensure:content-1", "refresh", "grants:shared-1"]);
    expect(logic.state).toMatchObject({
      shareLink: link,
      sharePermission: "invite_required",
      shareState: "success",
      shareTitleInput: "Reading notes",
      shareError: null,
    });
  });

  it("shows the error of a failed user load of the link", async () => {
    const { logic } = await setupNotesListViewLogicTest();
    const { params } = ensureParams({
      loadShareGrants: async () => {
        throw "offline";
      },
    });

    await logic.ensureViewerShareLink(params);

    await expect
      .poll(() => logic.state.shareError)
      .toBe("Failed to load shared users");
    expect(logic.state.shareState).toBe("success");
  });

  it("shows the error of a link that cannot be made", async () => {
    const { logic } = await setupNotesListViewLogicTest();
    const { params } = ensureParams({
      search: {
        ensureSharedLibraryEntryLink: async () => {
          throw new Error("Sharing is off for this content");
        },
      },
    });

    expect(await logic.ensureViewerShareLink(params)).toBeNull();
    expect(logic.state).toMatchObject({
      shareState: "error",
      shareError: "Sharing is off for this content",
      shareLink: null,
    });
  });

  it("shows a general error for a failure without a message", async () => {
    const { logic } = await setupNotesListViewLogicTest();
    const { params } = ensureParams({
      search: {
        ensureSharedLibraryEntryLink: async () => {
          throw "offline";
        },
      },
    });

    await logic.ensureViewerShareLink(params);

    expect(logic.state.shareError).toBe("Failed to create shared viewer link");
  });

  it("returns the link but changes nothing after close", async () => {
    const { logic } = await setupNotesListViewLogicTest();
    const answer = Promise.withResolvers<SharedLibraryEntryLinkListItem>();
    const { params, calls } = ensureParams({
      search: { ensureSharedLibraryEntryLink: () => answer.promise },
    });

    const request = logic.ensureViewerShareLink(params);
    await logic.cleanup();
    answer.resolve(buildShareLink());

    expect(await request).toEqual(buildShareLink());
    expect(calls).toEqual([]);
    expect(logic.state.shareLink).toBeNull();
  });

  it("returns null and shows nothing for a failure after close", async () => {
    const { logic } = await setupNotesListViewLogicTest();
    const answer = Promise.withResolvers<SharedLibraryEntryLinkListItem>();
    const { params } = ensureParams({
      search: { ensureSharedLibraryEntryLink: () => answer.promise },
    });

    const request = logic.ensureViewerShareLink(params);
    await logic.cleanup();
    answer.reject(new Error("Closed"));

    expect(await request).toBeNull();
    expect(logic.state.shareState).toBe("idle");
    expect(logic.state.shareError).toBeNull();
  });
});

describe("NotesListViewLogic share invite copy", () => {
  it("copies a new invite for an invite-only link", async () => {
    const { logic } = await setupNotesListViewLogicTest();
    const { params, copied, invites } = copyParams();

    await logic.copyShareInviteLink(params);

    expect(invites).toEqual([
      { sharedResourceId: "shared-1", permission: "collaborate" },
    ]);
    expect(copied).toEqual(["invite:invite-1"]);
    expect(logic.state.isShareInviteCopied).toBe(true);
  });

  it("copies the public link of a public link", async () => {
    const { logic } = await setupNotesListViewLogicTest();
    const { params, copied, invites } = copyParams({ sharePermission: "read" });

    await logic.copyShareInviteLink(params);

    expect(invites).toEqual([]);
    expect(copied).toEqual(["public:public-token-1"]);
  });

  it("copies nothing when the link title is not saved", async () => {
    const { logic } = await setupNotesListViewLogicTest();
    const { params, copied } = copyParams({ saveShareTitle: async () => null });

    await logic.copyShareInviteLink(params);

    expect(copied).toEqual([]);
    expect(logic.state.isShareInviteCopied).toBe(false);
    expect(logic.state.shareError).toBeNull();
  });

  it.each([
    { sharePermission: "invite_required", message: "Failed to copy invite" },
    { sharePermission: "read", message: "Failed to copy link" },
  ] as const)(
    "shows '$message' for a failed copy",
    async ({ sharePermission, message }) => {
      const { logic } = await setupNotesListViewLogicTest();
      const { params } = copyParams({
        sharePermission,
        clipboard: {
          copyText: async () => {
            throw "denied";
          },
        },
      });

      await logic.copyShareInviteLink(params);

      expect(logic.state.shareError).toBe(message);
      expect(logic.state.isShareInviteCopied).toBe(false);
    },
  );
});

describe("NotesListViewLogic share title", () => {
  function titleParams(overrides: Partial<ShareParams<"saveShareTitle">> = {}) {
    const updates: unknown[] = [];
    const sourceTitles: unknown[] = [];
    const params: ShareParams<"saveShareTitle"> = {
      title: "  Reading list  ",
      shareLink: buildShareLink(),
      ensureViewerShareLink: async () => {
        throw new Error("The link exists");
      },
      search: {
        updateSharedLibraryEntryLinkMetadata: async (input) => {
          updates.push(input);
          return { success: true };
        },
      },
      updateSharedNoteSourceTitle: (sharedResourceId, title) => {
        sourceTitles.push([sharedResourceId, title]);
      },
      ...overrides,
    };
    return { params, updates, sourceTitles };
  }

  it("saves a changed title without its spaces", async () => {
    const { logic } = await setupNotesListViewLogicTest();
    logic.setShareLink(buildShareLink({ description: "Kept" }));
    const { params, updates, sourceTitles } = titleParams();

    const saved = await logic.saveShareTitle(params);

    expect(updates).toEqual([
      { sharedResourceId: "shared-1", title: "Reading list" },
    ]);
    expect(sourceTitles).toEqual([["shared-1", "Reading list"]]);
    expect(saved).toEqual(buildShareLink({ title: "Reading list" }));
    expect(logic.state).toMatchObject({
      shareLink: buildShareLink({ title: "Reading list", description: "Kept" }),
      shareTitleInput: "Reading list",
      isShareTitleSaving: false,
    });
  });

  it("saves an empty title as no title", async () => {
    const { logic } = await setupNotesListViewLogicTest();
    const { params, updates } = titleParams({ title: "   " });

    const saved = await logic.saveShareTitle(params);

    expect(updates).toEqual([
      { sharedResourceId: "shared-1", title: undefined },
    ]);
    expect(saved?.title).toBeUndefined();
    expect(logic.state.shareTitleInput).toBe("");
  });

  it("does not save an unchanged title", async () => {
    const { logic } = await setupNotesListViewLogicTest();
    const { params, updates } = titleParams({ title: " Reading notes " });

    expect(await logic.saveShareTitle(params)).toEqual(buildShareLink());
    expect(updates).toEqual([]);
    expect(logic.state.shareTitleInput).toBe("Reading notes");
  });

  it("makes the link first when there is none", async () => {
    const { logic } = await setupNotesListViewLogicTest();
    const { params, updates } = titleParams({
      shareLink: null,
      ensureViewerShareLink: async () => buildShareLink({ title: undefined }),
    });

    await logic.saveShareTitle(params);

    expect(updates).toEqual([
      { sharedResourceId: "shared-1", title: "Reading list" },
    ]);
  });

  it("saves nothing when no link can be made", async () => {
    const { logic } = await setupNotesListViewLogicTest();
    const { params, updates } = titleParams({
      shareLink: null,
      ensureViewerShareLink: async () => null,
    });

    expect(await logic.saveShareTitle(params)).toBeNull();
    expect(updates).toEqual([]);
  });

  it("restores the saved title after a failed save", async () => {
    const { logic } = await setupNotesListViewLogicTest();
    logic.setShareTitleInput("  Reading list  ");
    const { params } = titleParams({
      search: {
        updateSharedLibraryEntryLinkMetadata: async () => {
          throw "offline";
        },
      },
    });

    expect(await logic.saveShareTitle(params)).toBeNull();
    expect(logic.state).toMatchObject({
      shareTitleInput: "Reading notes",
      shareError: "Failed to update link title",
      isShareTitleSaving: false,
    });
  });
});

describe("NotesListViewLogic share permission", () => {
  function permissionParams(
    overrides: Partial<ShareParams<"updateSharePermission">> = {},
  ) {
    const updates: unknown[] = [];
    const params: ShareParams<"updateSharePermission"> = {
      permission: "collaborate",
      shareLink: buildShareLink(),
      ensureViewerShareLink: async () => null,
      search: {
        updateSharedLibraryEntryLinkPermission: async (input) => {
          updates.push(input);
          return { accessMode: "public_link_contribute" } as never;
        },
      },
      getLinkPermissionFromAccessMode: (accessMode) =>
        accessMode === "public_link" ? "read" : "collaborate",
      ...overrides,
    };
    return { params, updates };
  }

  it("saves the permission and shows the new access mode", async () => {
    const { logic } = await setupNotesListViewLogicTest();
    logic.setShareLink(buildShareLink({ description: "Kept" }));
    await logic.copyShareInviteLink(copyParams().params);
    logic.setShareInviteRoleMenuOpen(true);
    const { params, updates } = permissionParams();

    await logic.updateSharePermission(params);

    expect(updates).toEqual([
      { sharedResourceId: "shared-1", permission: "collaborate" },
    ]);
    expect(logic.state).toMatchObject({
      sharePermission: "collaborate",
      shareLink: buildShareLink({
        description: "Kept",
        accessMode: "public_link_contribute",
      }),
      isShareInviteCopied: false,
      isShareInviteRoleMenuOpen: false,
      isSharePermissionSaving: false,
    });
  });

  it("closes the invite controls also when the permission stays the same", async () => {
    const { logic } = await setupNotesListViewLogicTest();
    logic.setShareLink(buildShareLink());
    await logic.copyShareInviteLink(copyParams().params);
    logic.setShareInviteRoleMenuOpen(true);
    const { params } = permissionParams({ permission: "read" });

    await logic.updateSharePermission(params);

    expect(logic.state).toMatchObject({
      sharePermission: "read",
      isShareInviteCopied: false,
      isShareInviteRoleMenuOpen: false,
    });
  });

  it("uses the given link when another link shows now", async () => {
    const { logic } = await setupNotesListViewLogicTest();
    logic.setShareLink(buildShareLink({ sharedResourceId: "shared-2" }));
    const { params } = permissionParams();

    await logic.updateSharePermission(params);

    expect(logic.state.shareLink).toEqual(
      buildShareLink({ accessMode: "public_link_contribute" }),
    );
  });

  it("changes nothing without a link", async () => {
    const { logic } = await setupNotesListViewLogicTest();
    const { params, updates } = permissionParams({ shareLink: null });

    await logic.updateSharePermission(params);

    expect(updates).toEqual([]);
    expect(logic.state.sharePermission).toBe("read");
  });

  it("restores the permission of the link after a failed save", async () => {
    const { logic } = await setupNotesListViewLogicTest();
    const { params } = permissionParams({
      search: {
        updateSharedLibraryEntryLinkPermission: async () => {
          throw "offline";
        },
      },
    });

    await logic.updateSharePermission(params);

    expect(logic.state).toMatchObject({
      sharePermission: "read",
      shareError: "Failed to update share permission",
      isSharePermissionSaving: false,
    });
  });
});

describe("NotesListViewLogic shared user removal", () => {
  function removeParams(
    overrides: Partial<ShareParams<"removeShareGrant">> = {},
  ) {
    const deletes: unknown[] = [];
    const params: ShareParams<"removeShareGrant"> = {
      grant: grant("user-2"),
      shareLink: buildShareLink(),
      removingGrantUserId: null,
      search: {
        deleteSharedResourceGrant: async (input) => {
          deletes.push(input);
          return { success: true };
        },
      },
      ...overrides,
    };
    return { params, deletes };
  }

  it("removes the user from the link and the list", async () => {
    const { logic } = await setupSharedUsers("user-1", "user-2");
    const { params, deletes } = removeParams();

    await logic.removeShareGrant(params);

    expect(deletes).toEqual([
      { sharedResourceId: "shared-1", granteeUserId: "user-2" },
    ]);
    expect(logic.state.shareGrants).toEqual([grant("user-1")]);
    expect(logic.state.removingGrantUserId).toBeNull();
  });

  it.each([
    { label: "without a link", overrides: { shareLink: null } },
    {
      label: "during another removal",
      overrides: { removingGrantUserId: "user-1" },
    },
  ])("removes nothing $label", async ({ overrides }) => {
    const { logic } = await setupSharedUsers("user-2");
    const { params, deletes } = removeParams(overrides);

    await logic.removeShareGrant(params);

    expect(deletes).toEqual([]);
    expect(logic.state.shareGrants).toEqual([grant("user-2")]);
  });

  it("keeps the user and shows the error of a failed removal", async () => {
    const { logic } = await setupSharedUsers("user-2");
    const { params } = removeParams({
      search: {
        deleteSharedResourceGrant: async () => {
          throw "offline";
        },
      },
    });

    await logic.removeShareGrant(params);

    expect(logic.state).toMatchObject({
      shareGrants: [grant("user-2")],
      shareError: "Failed to remove shared user",
      removingGrantUserId: null,
    });
  });
});
