// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import { mapUserTextSelectorContentIdDeterministic } from "@app/common/features/page-interactions/id-policy";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import { getContentIdForUrl } from "@app/common/features/page-interactions/utils";
import {
  buildAnnotationEntity,
  buildPageEntity,
} from "@/features/global-ui-state/ui/test-fixtures/global-ui-harness";
import {
  buildPayingUser,
  createDeferred,
  noteReferences,
  openMobileSidebar,
  openResolvedPage,
  PAGE_URL,
  settle,
} from "../../ui/test-fixtures/mobile-sidebar-page-harness";

const EXTERNAL_ID = getContentIdForUrl(PAGE_URL);
const savedPage = buildPageEntity("saved-page", {
  url: PAGE_URL,
  normalized_url: "news.example.com/story",
  external_id: EXTERNAL_ID,
});
const ownNote = buildAnnotationEntity("own-note", "Own", {
  user_id: "user-1",
  tag_ids: ["tag-1"],
});
const sharedNote = buildAnnotationEntity("shared-note", "Shared", {
  user_id: "user-2",
});

function highlight(id: string, fields: Record<string, unknown> = {}) {
  return {
    id,
    type: "selector",
    selector_type: "text_selector",
    quote: "Quote",
    target_id: "saved-page",
    created_at: 1,
    updated_at: 1,
    ...fields,
  };
}

/** A highlight whose id the page's own external id gives. */
async function newHighlight(fields: Record<string, unknown> = {}) {
  const id = await mapUserTextSelectorContentIdDeterministic({
    externalId: EXTERNAL_ID,
    quote: "Quote",
  });
  return highlight(id, fields);
}

const loadedHighlight = highlight("loaded-highlight", { image_id: "image-1" });

function reference(entity: Record<string, unknown> & { id: string }) {
  return { clientReferenceId: entity.id, entity };
}

function contentWithReference(id: string) {
  return {
    type: "doc",
    content: [{ type: "memex-reference", attrs: { contentId: id } }],
  };
}

async function openPage(
  options: {
    /** Opens the page unsaved, with no notes. */
    isUnsaved?: boolean;
    credits?: number;
    save?: (request: Record<string, unknown>) => Promise<unknown>;
  } = {},
) {
  const saves: Record<string, unknown>[] = [];
  const tracked: unknown[] = [];
  let idCount = 0;
  const sidebar = await openMobileSidebar({
    user: buildPayingUser(options.credits),
    remote: {
      onboarding: {
        trackAnnotationSave: async (params: unknown) => {
          tracked.push(params);
          return null;
        },
      },
      imageSupport: {
        uploadImage: async ({ id }: { id: string }) => ({
          success: true,
          entity: { id },
        }),
      },
      pageInteractions: {
        getContentInfoByExternalId: async () => ({
          page: options.isUnsaved ? null : savedPage,
        }),
        getReferencesForContentId: async () =>
          options.isUnsaved
            ? noteReferences([])
            : {
                ...noteReferences([
                  ownNote,
                  sharedNote,
                  loadedHighlight as unknown as ContentEntity,
                ]),
                rootReferenceIds: ["own-note", "shared-note"],
              },
        generateContentId: async () => `new-id-${++idCount}`,
        saveAnnotationWithRelationships: async (
          request: Record<string, unknown>,
        ) => {
          saves.push(request);
          return options.save
            ? options.save(request)
            : { processingRequestId: "job-1" };
        },
      },
    },
  });
  const pageId = await openResolvedPage(sidebar);
  const call = (method: string, ...args: unknown[]) =>
    sidebar.app.callFromPage("pageInteractions", method, ...args);
  const newId = () => call("generateContentId") as Promise<string>;
  const save = (request: Record<string, unknown>) =>
    call("saveAnnotationWithRelationships", {
      annotationMetadata: { content: { type: "doc", content: [] } },
      ...request,
    });
  /** Saves a new note with this reference only. */
  const saveReference = async (
    entity: Record<string, unknown> & { id: string },
  ) =>
    save({
      annotationId: await newId(),
      unsavedReferences: [reference(entity)],
    });
  return { ...sidebar, newId, pageId, save, saveReference, saves, tracked };
}

const NOT_ALLOWED = "Not allowed for this page: ";

describe("the note save of a page", () => {
  it("sends a new note and highlight without the fields the page may not set", async () => {
    const selector = await newHighlight();
    const page = await openPage();
    const annotationId = await page.newId();
    const content = contentWithReference(selector.id);
    const result = await page.save({
      annotationId,
      annotationMetadata: {
        content,
        private: true,
        user_id: "user-2",
        tag_ids: ["tag-2"],
      },
      unsavedReferences: [
        {
          ...reference({ ...selector, user_id: "user-2", tag_ids: ["tag-2"] }),
          relationship_type: "selector",
        },
      ],
      relatedContentIds: ["saved-page", selector.id],
      tag_ids: ["tag-2"],
      publicToken: "token",
    });

    expect(page.saves).toEqual([
      {
        annotationId,
        annotationMetadata: { content, private: true },
        unsavedReferences: [
          {
            clientReferenceId: selector.id,
            entity: { ...selector, external_id: EXTERNAL_ID },
            relationship_type: "selector",
          },
        ],
        relatedContentIds: ["saved-page", selector.id],
        tag_ids: [],
        isUpdate: false,
      },
    ]);
    expect(result).toEqual({ processingRequestId: "job-1" });
    await settle();
    expect(page.tracked).toEqual([
      {
        newSelectors: [
          {
            id: selector.id,
            metadata: { selector_type: "text_selector", quote: "Quote" },
            targetContentId: "saved-page",
          },
        ],
      },
    ]);
  });

  it("sends an unsaved page under its own URL, with its HTML", async () => {
    const page = await openPage({ isUnsaved: true });
    await page.saveReference({
      id: page.pageId,
      type: "web",
      title: "Story",
      url: "https://evil.example.org/",
      external_id: "elsewhere",
      user_id: "user-2",
      html: "<p>Story</p>",
    });
    expect(page.saves[0].unsavedReferences).toEqual([
      {
        clientReferenceId: page.pageId,
        entity: {
          id: page.pageId,
          type: "web",
          title: "Story",
          url: PAGE_URL,
          normalized_url: "news.example.com/story",
          external_id: EXTERNAL_ID,
          html: "<p>Story</p>",
        },
        skipFetchHydration: true,
      },
    ]);
  });

  it("answers only the items of the page, without their private fields", async () => {
    const page = await openPage({
      save: async ({ annotationId }) => ({
        entity: { id: annotationId, type: "annotation", tag_ids: ["tag-1"] },
        entities: [
          { id: "saved-page", type: "web", html: "<p>Private</p>" },
          { id: "other-page", type: "web" },
          { id: "loaded-highlight", type: "selector", full_text: "Private" },
        ],
        isNew: true,
        jobId: "job-1",
      }),
    });
    const annotationId = await page.newId();
    expect(await page.save({ annotationId })).toEqual({
      entity: { id: annotationId, type: "annotation" },
      entities: [
        { id: "saved-page", type: "web" },
        { id: "loaded-highlight", type: "selector" },
      ],
      isNew: true,
      jobId: "job-1",
    });
  });

  it("updates only the person's own note and keeps its tags", async () => {
    const page = await openPage();
    await page.save({
      annotationId: "own-note",
      isUpdate: true,
      tag_ids: ["tag-2"],
    });
    expect(page.saves[0]).toMatchObject({
      annotationId: "own-note",
      isUpdate: true,
      tag_ids: ["tag-1"],
    });
    await expect(
      page.save({ annotationId: "shared-note", isUpdate: true }),
    ).rejects.toThrow(`${NOT_ALLOWED}this note`);
    expect(page.saves).toHaveLength(1);
  });

  it("creates one note per handed-out id, with a retry after a failure", async () => {
    let isOffline = true;
    const page = await openPage({
      save: async () => {
        if (isOffline) throw new Error("Offline");
        return { processingRequestId: "job-1" };
      },
    });
    const refusal = `${NOT_ALLOWED}a note id this page was not given`;
    await expect(page.save({ annotationId: "made-up" })).rejects.toThrow(
      refusal,
    );
    const annotationId = await page.newId();
    await expect(page.save({ annotationId })).rejects.toThrow("Offline");
    isOffline = false;
    await page.save({ annotationId });
    await expect(page.save({ annotationId })).rejects.toThrow(refusal);
    // The note is the page's own now.
    await page.save({ annotationId, isUpdate: true });
    expect(page.saves).toHaveLength(3);
  });

  it("lets the page delete the highlight that it created", async () => {
    const selector = await newHighlight();
    const page = await openPage();
    const deleteSelector = () =>
      page.app.callFromPage("pageInteractions", "deleteSelector", {
        selectorContentId: selector.id,
      });
    await expect(deleteSelector()).rejects.toThrow(
      `${NOT_ALLOWED}this highlight`,
    );
    await page.saveReference(selector);
    // The scope lets the call through; the test serves no such method.
    await expect(deleteSelector()).rejects.not.toThrow(NOT_ALLOWED);
  });

  it("refuses highlights of another page", async () => {
    const page = await openPage();
    await expect(
      page.saveReference(highlight("made-up-highlight")),
    ).rejects.toThrow(`${NOT_ALLOWED}a highlight of another page`);
    const selector = await newHighlight({ target_id: "other-page" });
    await expect(page.saveReference(selector)).rejects.toThrow(
      `${NOT_ALLOWED}this highlight`,
    );
    await expect(
      page.saveReference({ ...selector, id: "own-note" }),
    ).rejects.toThrow(`${NOT_ALLOWED}this highlight`);
    expect(page.saves).toEqual([]);
  });

  it("takes a highlight image only from the backend or this document", async () => {
    const page = await openPage();
    const refusal = `${NOT_ALLOWED}the image of this highlight`;
    await page.saveReference(loadedHighlight);
    await expect(
      page.saveReference({ ...loadedHighlight, image_id: "image-2" }),
    ).rejects.toThrow(refusal);
    await expect(
      page.saveReference(await newHighlight({ image_id: "image-1" })),
    ).rejects.toThrow(refusal);

    const imageId = await page.newId();
    await page.app.callFromPage("imageSupport", "uploadImage", {
      id: imageId,
      isReference: true,
      bytes: "AAAA",
      mimeType: "image/png",
    });
    await page.saveReference(await newHighlight({ image_id: imageId }));
    expect(page.saves).toHaveLength(2);
  });

  it("refuses references that carry other items", async () => {
    const page = await openPage();
    const refusal = `${NOT_ALLOWED}this reference`;
    const selector = await newHighlight();
    await expect(
      page.saveReference({ ...selector, target_entity: savedPage }),
    ).rejects.toThrow(refusal);
    await expect(
      page.saveReference({ id: "other-page", type: "web" }),
    ).rejects.toThrow(refusal);
    await expect(
      page.saveReference({ id: "saved-page", type: "book" }),
    ).rejects.toThrow(refusal);
    await expect(
      page.save({
        annotationId: await page.newId(),
        unsavedReferences: [{ ...reference(selector), pdfSource: {} }],
      }),
    ).rejects.toThrow(refusal);
    await expect(
      page.save({
        annotationId: await page.newId(),
        unsavedReferences: Array.from({ length: 201 }, () =>
          reference(loadedHighlight),
        ),
      }),
    ).rejects.toThrow(`${NOT_ALLOWED}too many references`);
    expect(page.saves).toEqual([]);
  });

  it("refuses related items and content references of another page", async () => {
    const page = await openPage();
    await expect(
      page.save({
        annotationId: await page.newId(),
        relatedContentIds: ["saved-page", "other-page"],
      }),
    ).rejects.toThrow(`${NOT_ALLOWED}a related item of another page`);
    const saveContent = async (id: string) =>
      page.save({
        annotationId: await page.newId(),
        annotationMetadata: { content: contentWithReference(id) },
      });
    await expect(saveContent("other-page")).rejects.toThrow(
      `${NOT_ALLOWED}a reference to an item of another page`,
    );
    // The image that a loaded highlight shows is part of the page.
    await saveContent("image-1");
    expect(page.saves).toHaveLength(1);
  });

  it("needs credits only when the save adds the page", async () => {
    const saved = await openPage({ credits: 0 });
    await saved.save({ annotationId: await saved.newId() });
    expect(saved.saves).toHaveLength(1);

    await expect(
      saved.saveReference({ id: "saved-page", type: "web" }),
    ).rejects.toThrow();
    expect(saved.saves).toHaveLength(1);
    expect(saved.globalLogic.fullScreenOverlayStore.getSnapshot()?.type).toBe(
      "out-of-credits",
    );
  });

  it("needs credits for a note on an unsaved page", async () => {
    const page = await openPage({ credits: 0, isUnsaved: true });
    await expect(
      page.save({ annotationId: await page.newId() }),
    ).rejects.toThrow();
    expect(page.saves).toEqual([]);
  });

  it("gives no answer to a page that left during the save", async () => {
    const response = createDeferred<unknown>();
    const page = await openPage({ save: () => response.promise });
    const annotationId = await page.newId();
    const answer = vi.fn();
    void page.save({ annotationId }).then(answer, (error: Error) => {
      answer(error.message);
    });
    await settle();
    expect(page.saves).toHaveLength(1);
    // The same document, so the app still relays the answer.
    page.app.openPage({ url: `${PAGE_URL}/2`, documentKey: "document-1" });
    response.resolve({ processingRequestId: "job-1" });
    await settle();
    expect(answer).toHaveBeenCalledWith(`${NOT_ALLOWED}the page changed`);
  });
});
