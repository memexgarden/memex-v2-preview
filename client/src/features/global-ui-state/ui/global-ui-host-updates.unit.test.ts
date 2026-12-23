// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import type { UserDoc } from "@app/common/features/users/types";
import {
  buildPageEntity,
  buildTestUser,
  setupGlobalUILogicTest,
} from "./test-fixtures/global-ui-harness";

describe("global UI host updates", () => {
  it("applies the auth updates of the host", async () => {
    const { globalLogic } = await setupGlobalUILogicTest();
    const user = buildTestUser();
    const entitlements = {
      status: "active",
    } as unknown as UserDoc["entitlements"];

    globalLogic.completeWebsiteAuthentication(user, entitlements);
    expect(globalLogic.state.user).toEqual({ ...user, entitlements });
    expect(globalLogic.state.hasAuthSession).toBe(true);

    globalLogic.clearWebsiteAuthentication();
    expect(globalLogic.state.user).toBeNull();
    expect(globalLogic.state.hasAuthSession).toBe(false);
    expect(globalLogic.state.savingContentEntityIds).toEqual({});

    globalLogic.markWebsiteAuthenticated();
    expect(globalLogic.state.hasAuthSession).toBe(true);
  });

  it("changes the onboarding of the signed-in user only", async () => {
    const { globalLogic } = await setupGlobalUILogicTest();
    const onboardingPath = {
      path: "reader",
    } as unknown as NonNullable<UserDoc["onboardingPath"]>;

    globalLogic.updateOnboardingPath(onboardingPath);
    globalLogic.applyPricingOnboardingCompletion({
      path: onboardingPath,
      entitlements: undefined,
    });
    expect(globalLogic.state.user).toBeNull();

    globalLogic.setCurrentUser(buildTestUser());
    globalLogic.updateOnboardingPath(onboardingPath);
    expect(globalLogic.state.user?.onboardingPath).toEqual(onboardingPath);

    const entitlements = {
      status: "active",
    } as unknown as UserDoc["entitlements"];
    globalLogic.applyPricingOnboardingCompletion({
      path: onboardingPath,
      entitlements,
    });
    expect(globalLogic.state.user?.entitlements).toEqual(entitlements);
  });

  it("applies the display updates of the host", async () => {
    const { globalLogic } = await setupGlobalUILogicTest();
    const shadowRoot = document
      .createElement("div")
      .attachShadow({ mode: "open" });

    globalLogic.setColorTheme("light");
    expect(globalLogic.state.colorTheme).toBe("light");
    globalLogic.applyHostColorTheme("dark");
    expect(globalLogic.state.colorTheme).toBe("dark");
    expect(globalLogic.state.colorThemePreference).toBe("dark");
    globalLogic.attachShadowRoot(shadowRoot);
    expect(globalLogic.state.shadowRoot).toBe(shadowRoot);
    globalLogic.setPermissionRequestVisible(true);
    expect(globalLogic.state.showPermissionRequest).toBe(true);
    globalLogic.setSidebarOpen(true);
    expect(globalLogic.state.isSidebarOpen).toBe(true);
    globalLogic.setCurrentContentEntity("page-1");
    expect(globalLogic.state.currentContentEntity).toBe("page-1");
    globalLogic.setVisitedSharedLinks(["https://memex.garden/s/1"] as never);
    expect(globalLogic.state.visitedSharedLinks).toEqual([
      "https://memex.garden/s/1",
    ]);
  });

  it("switches between the Kindle import overlay and the sync button", async () => {
    const { globalLogic } = await setupGlobalUILogicTest();
    const overlay = { notebookCount: 2 } as never;
    const button = { label: "Sync" } as never;

    globalLogic.showKindleImportLoginComplete(overlay);
    expect(globalLogic.state.kindleImportLoginCompleteOverlay).toBe(overlay);
    expect(globalLogic.state.kindleImportNotebookSyncButton).toBeNull();

    globalLogic.showKindleImportNotebookSyncButton(button);
    expect(globalLogic.state.kindleImportNotebookSyncButton).toBe(button);
    expect(globalLogic.state.kindleImportLoginCompleteOverlay).toBeNull();

    globalLogic.showKindleImportLoginComplete(overlay);
    globalLogic.dismissKindleImportLoginComplete();
    expect(globalLogic.state.kindleImportLoginCompleteOverlay).toBeNull();
  });

  it("applies the Twitter notices of the host", async () => {
    const { globalLogic } = await setupGlobalUILogicTest();
    const viewer = { handle: "reader" } as never;
    const notice = { type: "claimed" } as never;

    globalLogic.setTwitterBotDashboardViewer(viewer);
    globalLogic.setTwitterClaimDashboardNotice(notice);

    expect(globalLogic.state.twitterBotDashboardViewer).toBe(viewer);
    expect(globalLogic.state.twitterClaimDashboardNotice).toBe(notice);
  });
});

describe("global UI tab guards", () => {
  it("blocks the tab unload while a process runs", async () => {
    const { globalLogic } = await setupGlobalUILogicTest();
    let finish: () => void = () => undefined;
    const process = globalLogic.runWithTabBlocking(
      () =>
        new Promise<string>((resolve) => {
          finish = () => resolve("done");
        }),
    );

    const blockedUnload = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(blockedUnload);
    expect(blockedUnload.defaultPrevented).toBe(true);

    finish();
    await expect(process).resolves.toBe("done");
    const freeUnload = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(freeUnload);
    expect(freeUnload.defaultPrevented).toBe(false);
  });

  it("marks an extension without a runtime id as invalidated", async () => {
    const { globalLogic, services } = await setupGlobalUILogicTest();
    expect(globalLogic.checkExtensionValidity()).toBe(false);

    vi.spyOn(services.webExtension, "hasRuntimeId").mockReturnValue(false);

    expect(globalLogic.checkExtensionValidity()).toBe(true);
    expect(globalLogic.state.extensionInvalidated).toBe(true);
  });

  it("ignores an invalidation from a ping replaced by a successful one", async () => {
    const { globalLogic, services } = await setupGlobalUILogicTest();
    const obsolete = Promise.withResolvers<void>();
    vi.spyOn(services.webExtension, "sendRuntimeMessage")
      .mockReturnValueOnce(obsolete.promise)
      .mockResolvedValueOnce(undefined);
    globalLogic.checkExtensionValidity();
    globalLogic.checkExtensionValidity();
    obsolete.reject(new Error("Extension context invalidated."));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(globalLogic.state.extensionInvalidated).toBeFalsy();
  });

  it("marks the extension as invalidated when the ping says so", async () => {
    const { globalLogic, services } = await setupGlobalUILogicTest();
    vi.spyOn(services.webExtension, "sendRuntimeMessage").mockRejectedValue(
      new Error("Extension context invalidated."),
    );

    expect(globalLogic.checkExtensionValidity()).toBe(false);

    await vi.waitFor(() => {
      expect(globalLogic.state.extensionInvalidated).toBe(true);
    });
  });
});

describe("global UI page icon", () => {
  it("chooses the icon from the content type", async () => {
    const { globalLogic } = await setupGlobalUILogicTest();

    expect(
      globalLogic.getCurrentPageIcon(
        buildPageEntity("page-1", {
          favicon_url: "https://example.com/favicon.ico",
        }),
      ),
    ).toBe("https://example.com/favicon.ico");
    expect(
      globalLogic.getCurrentPageIcon({
        ...buildPageEntity("video-1"),
        type: "youtube",
      } as never),
    ).toBe("youtubeLogo");
    expect(
      globalLogic.getCurrentPageIcon({
        ...buildPageEntity("thread-1"),
        type: "subreddit",
      } as never),
    ).toBe("reddit");
  });
});
