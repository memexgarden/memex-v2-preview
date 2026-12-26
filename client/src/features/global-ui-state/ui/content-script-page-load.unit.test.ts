// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import type { InPageStandbyHandoff } from "@/features/in-page-ui/types";
import { buildPageEntity } from "./test-fixtures/global-ui-harness";
import {
  setCurrentPageUrl,
  setupContentScriptLogicTest,
} from "./test-fixtures/content-script-harness";

function currentEntity(
  logic: Awaited<ReturnType<typeof setupContentScriptLogicTest>>["logic"],
) {
  const { currentContentEntity, contentEntities } = logic.state;
  return currentContentEntity ? contentEntities[currentContentEntity] : null;
}

describe("ContentScriptGlobalUILogic page load", () => {
  it("shows an unsaved provisional entity for a page that is not saved", async () => {
    const { logic, user, callsTo } = await setupContentScriptLogicTest({
      url: "https://example.com/articles/one",
      remote: {
        pageInteractions: {
          getPersonalPageStatus: async () => ({ unsaved: true }),
        },
      },
    });

    expect(logic.state.csLoadState).toBe("success");
    expect(logic.isPageReadyForStorageOps()).toBe(true);
    expect(currentEntity(logic)).toMatchObject({
      type: "web",
      unsaved: true,
      user_id: user.id,
      tag_ids: [],
      external_id: "example.com--articles--one",
    });
    expect(Object.keys(logic.state.contentEntities)).toHaveLength(1);
    expect(callsTo("pageInteractions", "getPersonalPageStatus")).toEqual([
      {
        externalId: "example.com--articles--one",
        normalizedUrl: "example.com/articles/one",
      },
    ]);
    expect(callsTo("pageInteractions", "setBadgeText")).toEqual([""]);
  });

  it("uses the status that the standby read, and does not ask again", async () => {
    const takePageStatus = vi.fn<InPageStandbyHandoff["takePageStatus"]>(
      async () => ({
        page: null,
        unsaved: true,
        noteCount: 0,
      }),
    );
    const { logic, user, callsTo } = await setupContentScriptLogicTest({
      url: "https://example.com/articles/one",
      initialInputs: { takePageStatus },
    });
    expect(currentEntity(logic)).toMatchObject({ unsaved: true });
    expect(takePageStatus).toHaveBeenCalledExactlyOnceWith({
      userId: user.id,
      externalId: "example.com--articles--one",
    });
    expect(callsTo("pageInteractions", "getPersonalPageStatus")).toEqual([]);
  });

  it("replaces the provisional entity with the saved page and loads its notes", async () => {
    const savedPage = buildPageEntity("saved-page-1", {
      title: "Saved article",
      url: "https://example.com/articles/two",
    });
    const { logic, callsTo } = await setupContentScriptLogicTest({
      url: "https://example.com/articles/two",
      remote: {
        pageInteractions: {
          getPersonalPageStatus: async () => ({
            unsaved: false,
            page: savedPage,
            noteCount: 2,
          }),
        },
      },
    });

    expect(logic.state.currentContentEntity).toBe("saved-page-1");
    expect(currentEntity(logic)).toMatchObject({
      id: "saved-page-1",
      title: "Saved article",
      unsaved: false,
    });
    expect(Object.keys(logic.state.contentEntities)).toEqual(["saved-page-1"]);
    expect(callsTo("pageInteractions", "setBadgeText")).toEqual(["", "❤️"]);
    expect(
      callsTo("pageInteractions", "getReferencesForContentId"),
    ).toContainEqual(
      expect.objectContaining({
        contentId: "saved-page-1",
        mode: "content-notes",
        noteAuthorScope: "own",
      }),
    );
    expect(logic.state.notesLoadStateByContentEntityId["saved-page-1"]).toBe(
      "success",
    );
  });

  it("opens the entity that a viewer route names without asking for the page status", async () => {
    const viewerEntity = buildPageEntity("viewer-content-1", {
      title: "  Viewer title ",
    });
    const { logic, callsTo } = await setupContentScriptLogicTest({
      url: "https://memex.garden/read/viewer-content-1",
      remote: {
        pageInteractions: {
          getContentEntities: async () => [viewerEntity],
        },
      },
    });

    expect(callsTo("pageInteractions", "getContentEntities")).toEqual([
      { contentIds: ["viewer-content-1"] },
    ]);
    expect(callsTo("pageInteractions", "getPersonalPageStatus")).toEqual([]);
    expect(logic.state.currentContentEntity).toBe("viewer-content-1");
    expect(currentEntity(logic)).toMatchObject({
      id: "viewer-content-1",
      title: "Viewer title",
      unsaved: false,
    });
    expect(logic.isPageReadyForStorageOps()).toBe(true);
    expect(logic.state.csLoadState).toBe("success");
  });

  it("reports a failed saved page status and keeps the page ready to save", async () => {
    const { logic, events, capturedErrors } = await setupContentScriptLogicTest(
      {
        url: "https://example.com/articles/three",
        remote: {
          pageInteractions: {
            getPersonalPageStatus: async () => {
              throw new Error("status failed");
            },
          },
        },
      },
    );

    expect(logic.isPageReadyForStorageOps()).toBe(true);
    expect(currentEntity(logic)).toMatchObject({ unsaved: true });
    expect(logic.state.initialPersonalNoteCount).toBeUndefined();
    expect(events).toContainEqual({
      type: "showError",
      errorCategory: "yellow",
      message: "Could not load saved page status.",
    });
    expect(capturedErrors).toContainEqual(
      expect.objectContaining({
        type: "captureError",
        options: {
          context: "cs-load-saved-page-state-failed",
          errorClass: "yellow",
        },
      }),
    );
  });

  it("does not write the state of a load that a navigation superseded", async () => {
    let releaseFirstStatus: (status: unknown) => void = () => undefined;
    const firstStatus = new Promise((resolve) => {
      releaseFirstStatus = resolve;
    });
    const staleSavedPage = buildPageEntity("stale-page", {
      url: "https://example.com/first",
    });
    const { logic, callsTo, eventsOfType } = await setupContentScriptLogicTest({
      url: "https://example.com/first",
      initialize: false,
      remote: {
        pageInteractions: {
          getPersonalPageStatus: (async ({
            normalizedUrl,
          }: {
            normalizedUrl: string;
          }) =>
            normalizedUrl === "example.com/first"
              ? firstStatus
              : { unsaved: true }) as never,
        },
      },
    });

    const initialized = logic.initialize();
    await vi.waitFor(() =>
      expect(callsTo("pageInteractions", "getPersonalPageStatus")).toHaveLength(
        1,
      ),
    );
    await vi.waitFor(() =>
      expect(logic.state.currentContentEntity).toBeDefined(),
    );

    setCurrentPageUrl("https://example.com/second");
    await logic.remoteInterface.navigation.handleUrlChanged({
      url: window.location.href,
    });
    await vi.waitFor(() =>
      expect(callsTo("pageInteractions", "getPersonalPageStatus")).toHaveLength(
        2,
      ),
    );
    await vi.waitFor(() =>
      expect(currentEntity(logic)).toMatchObject({
        external_id: "example.com--second",
      }),
    );

    releaseFirstStatus({ unsaved: false, page: staleSavedPage, noteCount: 3 });
    await initialized;

    expect(logic.state.contentEntities["stale-page"]).toBeUndefined();
    expect(currentEntity(logic)).toMatchObject({
      unsaved: true,
      external_id: "example.com--second",
    });
    expect(callsTo("pageInteractions", "setBadgeText")).not.toContain("❤️");
    expect(eventsOfType("showError")).toEqual([]);
  });
});
