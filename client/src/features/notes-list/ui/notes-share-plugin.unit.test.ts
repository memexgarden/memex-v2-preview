// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import type { SharedResourceGrantListItem } from "@app/common/features/sharing/types";
import { getMemexUrl } from "@/features/core/utils/memex-url-utils";
import { buildTestUser } from "@/features/global-ui-state/ui/test-fixtures/global-ui-harness";
import { buildShareLink, CONTENT_ID } from "./test-notes-list-view-logic";
import { setupNotesShareTest } from "./test-notes-share";

const ada: SharedResourceGrantListItem = {
  grantId: "grant-ada",
  userId: "ada",
  role: "viewer",
  name: "Ada",
};
const ensureCall = {
  ensure: { contentId: CONTENT_ID, accessMode: "public_link" },
};
const linkCalls = [
  ensureCall,
  "refresh sources",
  { grants: { sharedResourceId: "shared-1" } },
];

type ShareTest = Awaited<ReturnType<typeof setupNotesShareTest>>;

/** Signs in a user whose profile load gives `profileName`. */
function signIn(
  globalLogic: ShareTest["globalLogic"],
  user: { name?: string; profileName?: string },
) {
  let finish: () => void = () => undefined;
  const isLoaded = new Promise<void>((resolve) => {
    finish = resolve;
  });
  vi.spyOn(globalLogic, "state", "get").mockReturnValue({
    ...globalLogic.state,
    user: { ...buildTestUser(), name: user.name ?? "" },
    publicUserProfilesById: {},
  });
  const hydrate = vi.fn(async () => {
    await isLoaded;
    return user.profileName == null ? null : { name: user.profileName };
  });
  Object.assign(globalLogic, { hydrateCurrentUserPublicProfile: hydrate });
  return { hydrate, finish };
}

describe("The share dropdown of the notes list", () => {
  it("makes the link of a user with a name at once", async () => {
    const { share, view, calls, globalLogic } = await setupNotesShareTest({
      search: { listSharedResourceGrants: async () => ({ grants: [ada] }) },
    });
    const { hydrate } = signIn(globalLogic, { name: "Grace" });

    share.openShareDropdown();
    expect(view.state).toMatchObject({
      isShareDropdownOpen: true,
      shareState: "running",
    });
    await expect.poll(() => view.state.shareGrants).toEqual([ada]);

    expect(hydrate).not.toHaveBeenCalled();
    expect(calls).toEqual(linkCalls.slice(0, 2));
    expect(view.state).toMatchObject({
      shareLink: buildShareLink(),
      shareState: "success",
      sharePermission: "read",
    });
  });

  it("asks a user without a name for one before it makes the link", async () => {
    const { share, view, calls, globalLogic } = await setupNotesShareTest();
    const { finish } = signIn(globalLogic, {});

    share.openShareDropdown();
    expect(view.state.shareState).toBe("running");
    finish();
    await expect.poll(() => view.state.isShareDisplayNameGateOpen).toBe(true);
    expect(view.state.shareState).toBe("idle");
    expect(calls).toEqual([]);

    await share.createShareLinkAfterDisplayNameGate();
    expect(view.state.isShareDisplayNameGateOpen).toBe(false);
    expect(calls).toEqual(linkCalls);
  });

  it("makes the link when the loaded profile has a name", async () => {
    const { share, view, calls, globalLogic } = await setupNotesShareTest();
    signIn(globalLogic, { profileName: "Grace" }).finish();

    share.openShareDropdown();
    await expect.poll(() => view.state.shareState).toBe("success");

    expect(view.state.isShareDisplayNameGateOpen).toBe(false);
    expect(calls).toEqual(linkCalls);
  });

  it("makes no link when the list closes during the profile load", async () => {
    const { share, calls, globalLogic, stop } = await setupNotesShareTest();
    const { hydrate, finish } = signIn(globalLogic, { profileName: "Grace" });

    share.openShareDropdown();
    expect(hydrate).toHaveBeenCalledTimes(1);
    const stopped = stop();
    finish();
    await stopped;
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(calls).toEqual([]);
  });

  it("drops the users that an earlier run of the list loaded", async () => {
    let answer: (result: {
      grants: SharedResourceGrantListItem[];
    }) => void = () => undefined;
    const { share, view, start, stop } = await setupNotesShareTest({
      search: {
        listSharedResourceGrants: () =>
          new Promise((resolve) => {
            answer = resolve;
          }),
      },
    });
    await share.ensureViewerShareLink();

    await stop();
    await start();
    answer({ grants: [ada] });
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(view.state.shareGrants).toEqual([]);
  });

  it("saves the title and tells the notes when it closes", async () => {
    const { share, view, calls } = await setupNotesShareTest();
    await share.ensureViewerShareLink();
    calls.length = 0;
    view.setShareInviteRoleMenuOpen(true);
    view.setShareDropdownOpen(true);
    view.setShareTitleInput(" New title ");

    share.closeShareDropdown();
    expect(view.state).toMatchObject({
      isShareDropdownOpen: false,
      isShareInviteRoleMenuOpen: false,
    });
    await expect.poll(() => view.state.shareLink?.title).toBe("New title");

    expect(calls).toEqual([
      { title: { sharedResourceId: "shared-1", title: "New title" } },
      { sourceTitle: ["shared-1", "New title"] },
    ]);
  });

  it("closes without a request when there is no link", async () => {
    const { share, view, calls } = await setupNotesShareTest();
    view.setShareDropdownOpen(true);

    share.closeShareDropdown();
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(view.state.isShareDropdownOpen).toBe(false);
    expect(calls).toEqual([]);
  });
});

describe("The share link of the notes list", () => {
  it("makes no link for content that cannot be shared", async () => {
    const blocked = await setupNotesShareTest({
      inputs: { canShareNotes: false },
    });
    expect(await blocked.share.ensureViewerShareLink()).toBeNull();
    const unknown = await setupNotesShareTest({
      inputs: { globalContentEntityId: null },
    });
    expect(await unknown.share.ensureViewerShareLink()).toBeNull();

    expect([...blocked.calls, ...unknown.calls]).toEqual([]);
    expect(blocked.view.state.shareState).toBe("idle");
  });

  it("makes no link while the entities section shows", async () => {
    const { share, view, calls, inputs } = await setupNotesShareTest();
    view.setSelectedSidebarSection("namedEntities");
    expect(await share.ensureViewerShareLink()).toBeNull();
    expect(calls).toEqual([]);

    // The list leaves a section that it offers no longer.
    view.receiveInputs({ ...inputs, shouldShowNamedEntitiesOption: false });
    await share.ensureViewerShareLink();

    expect(calls).toEqual(linkCalls);
  });

  it("sends unsaved content without its display fields", async () => {
    const { share, view, calls, inputs } = await setupNotesShareTest();
    view.setSharePermission("collaborate");
    view.receiveInputs({
      ...inputs,
      share: {
        ...inputs.share,
        resolvedContentEntity: {
          id: "local-1",
          type: "web",
          title: "Memex",
          unsaved: true,
          renderKey: "key",
          isFake: true,
        } as unknown as ContentEntity,
      },
    });

    await share.ensureViewerShareLink();

    expect(calls[0]).toEqual({
      ensure: {
        contentId: CONTENT_ID,
        accessMode: "public_link_contribute",
        unsavedContent: {
          clientReferenceId: CONTENT_ID,
          entity: { id: CONTENT_ID, type: "web", title: "Memex" },
        },
      },
    });
  });

  it("copies the public link", async () => {
    const { share, view, calls } = await setupNotesShareTest();
    share.toggleInviteRoleMenuOrCopyLink();
    expect(calls).toEqual([]);
    await share.ensureViewerShareLink();
    calls.length = 0;

    share.toggleInviteRoleMenuOrCopyLink();
    await expect.poll(() => view.state.isShareInviteCopied).toBe(true);

    expect(calls).toEqual([
      { copy: expect.stringContaining("library-entry-1") },
    ]);
  });

  it("copies an invite for the chosen role of an invite link", async () => {
    const { share, view, calls } = await setupNotesShareTest({
      link: { accessMode: "granted" },
    });
    await share.ensureViewerShareLink();
    calls.length = 0;

    share.toggleInviteRoleMenuOrCopyLink();
    expect(view.state.isShareInviteRoleMenuOpen).toBe(true);
    await share.copyShareInviteLink();
    expect(calls).toEqual([]);
    await share.copyShareInviteLink("collaborate");

    expect(calls).toEqual([
      { invite: { sharedResourceId: "shared-1", permission: "collaborate" } },
      { copy: getMemexUrl("/invite?key=invite%201") },
    ]);
  });

  it("saves a chosen permission and ignores other values", async () => {
    const { share, view, calls } = await setupNotesShareTest();
    await share.ensureViewerShareLink();
    calls.length = 0;

    share.selectSharePermission(null);
    share.selectSharePermission("owner");
    share.selectSharePermission("invite_required");
    await expect.poll(() => view.state.shareLink?.accessMode).toBe("granted");

    expect(calls).toEqual([
      {
        permission: {
          sharedResourceId: "shared-1",
          permission: "invite_required",
        },
      },
    ]);
  });

  it("removes a user of the link", async () => {
    const { share, view, calls } = await setupNotesShareTest({
      search: { listSharedResourceGrants: async () => ({ grants: [ada] }) },
    });
    await share.ensureViewerShareLink();
    await expect.poll(() => view.state.shareGrants).toEqual([ada]);
    calls.length = 0;

    await share.removeShareGrant(ada);

    expect(view.state.shareGrants).toEqual([]);
    expect(calls).toEqual([
      { removeGrant: { sharedResourceId: "shared-1", granteeUserId: "ada" } },
    ]);
  });
});

describe("The title field of the share link", () => {
  function press(key: string, overrides: { isComposing?: boolean } = {}) {
    return {
      key,
      defaultPrevented: false,
      nativeEvent: { isComposing: overrides.isComposing ?? false },
      currentTarget: { value: "Typed title" },
      stopPropagation: vi.fn(),
      preventDefault: vi.fn(),
    };
  }

  it("saves with Enter, but not while an input method composes", async () => {
    const { share, view, calls } = await setupNotesShareTest();
    await share.ensureViewerShareLink();
    calls.length = 0;

    const composing = press("Enter", { isComposing: true });
    share.handleShareTitleKeyDown(composing);
    expect(composing.stopPropagation).toHaveBeenCalledTimes(1);
    expect(composing.preventDefault).not.toHaveBeenCalled();
    const enter = press("Enter");
    share.handleShareTitleKeyDown(enter);
    await expect.poll(() => view.state.shareLink?.title).toBe("Typed title");

    expect(enter.preventDefault).toHaveBeenCalledTimes(1);
    expect(calls).toHaveLength(2);
  });

  it("goes back to the saved title with Escape", async () => {
    const { share, view } = await setupNotesShareTest();
    await share.ensureViewerShareLink();
    view.setShareTitleInput("Typed title");

    share.handleShareTitleKeyDown(press("Escape"));

    expect(view.state.shareTitleInput).toBe("Reading notes");
  });
});
