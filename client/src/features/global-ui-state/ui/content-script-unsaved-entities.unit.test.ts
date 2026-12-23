// @vitest-environment happy-dom
import { Effect } from "effect";
import { describe, expect, it, vi } from "vitest";
import { mapSharedContentIdDeterministic } from "@app/common/features/core/utils/content/content-id-policy";
import { buildPageEntity } from "./test-fixtures/global-ui-harness";
import {
  setCurrentPageUrl,
  setupContentScriptLogicTest,
} from "./test-fixtures/content-script-harness";

type Harness = Awaited<ReturnType<typeof setupContentScriptLogicTest>>;

function currentEntity(logic: Harness["logic"]) {
  const { currentContentEntity, contentEntities } = logic.state;
  return currentContentEntity ? contentEntities[currentContentEntity] : null;
}

const unsavedStatus = {
  pageInteractions: {
    getPersonalPageStatus: async () => ({ unsaved: true }),
  },
};

const noteContent = {
  type: "doc",
  content: [{ type: "paragraph", content: [{ type: "text", text: "A note" }] }],
};

function saveAnnotationRemote() {
  return {
    pageInteractions: {
      ...unsavedStatus.pageInteractions,
      saveAnnotationWithRelationships: async () => ({
        entities: [],
        tags: [],
      }),
    },
  };
}

describe("ContentScriptGlobalUILogic unsaved shared entities", () => {
  it("builds an unsaved tweet with a shared id for a tweet URL", async () => {
    const { logic } = await setupContentScriptLogicTest({
      url: "https://x.com/jack/status/20",
      remote: unsavedStatus,
    });

    expect(logic.state.currentContentEntity).toBe(
      await mapSharedContentIdDeterministic({
        type: "twitter",
        externalId: "20",
      }),
    );
    expect(currentEntity(logic)).toMatchObject({
      type: "twitter",
      unsaved: true,
      external_id: "20",
      url: "https://x.com/jack/status/20",
      author_handle: "jack",
      text: "",
      media: [],
      tag_ids: [],
    });
    expect(logic.isPageReadyForStorageOps()).toBe(true);
  });

  it("builds an unsaved video with a shared id for a YouTube URL", async () => {
    const url = "https://www.youtube.com/watch?v=abcdefghijk";
    const { logic } = await setupContentScriptLogicTest({
      url,
      remote: unsavedStatus,
    });

    expect(logic.state.currentContentEntity).toBe(
      await mapSharedContentIdDeterministic({
        type: "youtube",
        externalId: "abcdefghijk",
      }),
    );
    expect(currentEntity(logic)).toMatchObject({
      type: "youtube",
      unsaved: true,
      external_id: "abcdefghijk",
      url,
      description: "",
      tag_ids: [],
    });
  });

  const metadataWaits = [
    {
      type: "video",
      url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
      nextUrl: "https://www.youtube.com/watch?v=abcdefghijk",
      holdMetadata: ({ services }: Harness, wait: Effect.Effect<string>) =>
        vi
          .spyOn(services.globalUIBrowser, "waitForYouTubeTitle")
          .mockReturnValueOnce(wait)
          .mockReturnValue(Effect.never),
    },
    {
      type: "tweet",
      url: "https://x.com/jack/status/20",
      nextUrl: "https://x.com/jack/status/21",
      holdMetadata: ({ services }: Harness, wait: Effect.Effect<string>) =>
        vi
          .spyOn(services.twitter, "waitForTweetMetadata")
          .mockReturnValueOnce(
            wait.pipe(Effect.map((title) => ({ title }) as never)),
          )
          .mockReturnValue(Effect.never),
    },
  ];

  it.each(metadataWaits)(
    "does not add $type metadata that a stopped run was waiting for",
    async ({ url, holdMetadata }) => {
      const harness = await setupContentScriptLogicTest({
        url,
        remote: unsavedStatus,
        initialize: false,
      });
      const { logic } = harness;
      const title = Promise.withResolvers<string>();
      const metadata = holdMetadata(
        harness,
        Effect.promise(() => title.promise),
      );
      await logic.initialize();
      expect(metadata).toHaveBeenCalledTimes(1);

      await logic.cleanup();
      await logic.initialize();
      expect(metadata).toHaveBeenCalledTimes(2);
      const entityOfRestart = currentEntity(logic);
      title.resolve("Title of the stopped run");
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(entityOfRestart).toMatchObject({ unsaved: true });
      expect(currentEntity(logic)).toEqual(entityOfRestart);
    },
  );

  it.each(metadataWaits)(
    "releases the $type metadata wait when the page changes",
    async ({ url, nextUrl, holdMetadata }) => {
      const harness = await setupContentScriptLogicTest({
        url,
        remote: unsavedStatus,
        initialize: false,
      });
      const { logic } = harness;
      const release = vi.fn();
      const metadata = holdMetadata(
        harness,
        Effect.callback<string>(() => Effect.sync(release)),
      );
      await logic.initialize();
      expect(release).not.toHaveBeenCalled();

      setCurrentPageUrl(nextUrl);
      await logic.events.emit({
        type: "page_urlChanged",
        url: window.location.href,
      });

      expect(release).toHaveBeenCalledOnce();
      expect(metadata).toHaveBeenCalledTimes(2);
      expect(currentEntity(logic)).toMatchObject({ url: nextUrl });
    },
  );

  it("does not build an entity for an X page that is not a tweet or profile", async () => {
    const { logic, callsTo } = await setupContentScriptLogicTest({
      url: "https://x.com/home",
      remote: unsavedStatus,
    });

    expect(logic.state.csLoadState).toBe("success");
    expect(logic.isPageReadyForStorageOps()).toBe(false);
    expect(logic.state.currentContentEntity).toBeUndefined();
    expect(callsTo("pageInteractions", "getPersonalPageStatus")).toEqual([]);
  });

  it("sends the unsaved page with a note that targets it", async () => {
    const { logic, callsTo } = await setupContentScriptLogicTest({
      url: "https://example.com/articles/note",
      remote: saveAnnotationRemote(),
    });
    const pageId = logic.state.currentContentEntity;
    if (!pageId) throw new Error("The page did not load");

    await logic.saveNoteToPage(noteContent, pageId);

    const [request] = callsTo(
      "pageInteractions",
      "saveAnnotationWithRelationships",
    ) as Array<{
      unsavedReferences: Array<{
        clientReferenceId: string;
        entity: Record<string, unknown>;
      }>;
    }>;
    expect(request.unsavedReferences).toHaveLength(1);
    expect(request.unsavedReferences[0]).toMatchObject({
      clientReferenceId: pageId,
      entity: {
        id: pageId,
        type: "web",
        external_id: "example.com--articles--note",
      },
    });
  });

  it("sends a saved page with a note only when its id differs from the local page id", async () => {
    const savedPage = buildPageEntity("saved-elsewhere-1", {
      url: "https://example.com/articles/saved",
      external_id: "example.com--articles--saved",
    });
    const { logic, callsTo } = await setupContentScriptLogicTest({
      url: "https://example.com/articles/saved",
      remote: {
        pageInteractions: {
          getPersonalPageStatus: async () => ({
            unsaved: false,
            page: savedPage,
            noteCount: 0,
          }),
          saveAnnotationWithRelationships: async () => ({
            entities: [],
            tags: [],
          }),
        },
      },
    });

    await logic.saveNoteToPage(noteContent, "saved-elsewhere-1");

    const [request] = callsTo(
      "pageInteractions",
      "saveAnnotationWithRelationships",
    ) as Array<{
      unsavedReferences: Array<{
        clientReferenceId: string;
        entity: Record<string, unknown>;
      }>;
    }>;
    expect(request.unsavedReferences).toHaveLength(1);
    expect(request.unsavedReferences[0]).toMatchObject({
      clientReferenceId: "saved-elsewhere-1",
      entity: { id: "saved-elsewhere-1", type: "web" },
    });
  });
});
