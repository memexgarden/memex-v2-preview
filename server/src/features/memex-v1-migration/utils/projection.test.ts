import { afterEach, expect, it, vi } from "vitest";
import { MEMEX_V1_FIREBASE_PROJECT_ID } from "./contracts";
import { projectMemexV1Snapshot } from "./projection";
import {
  buildMemexV1DryRunReport,
  selectRepresentativeProjection,
} from "./projection-report";
import { MemexV1FirestoreSource } from "./source";
import { TestMigrationBackend } from "./test-migration-backend";
import {
  addLibraryDocuments,
  PDF_CONTENT_ID,
  TEST_USER_ID,
  VIDEO_CONTENT_ID,
  WEB_CONTENT_ID,
} from "./test-migration-worker";

afterEach(() => vi.unstubAllGlobals());

async function project(backend: TestMigrationBackend) {
  const source = new MemexV1FirestoreSource({
    projectId: MEMEX_V1_FIREBASE_PROJECT_ID,
    getAccessToken: async () => "access",
    fetchImpl: backend.fetch,
  });
  return projectMemexV1Snapshot({
    snapshot: await source.readSnapshot("legacy"),
    destinationUserId: TEST_USER_ID,
  });
}

it("projects a V1 library and counts what it cannot resolve", async () => {
  const backend = new TestMigrationBackend();
  addLibraryDocuments(backend);
  const projection = await project(backend);

  expect(
    projection.content.map((item) => [item.sourceId, item.contentId, item.url]),
  ).toEqual([
    ["web", WEB_CONTENT_ID, "https://memex.garden/"],
    ["video", VIDEO_CONTENT_ID, "https://www.youtube.com/watch?v=dQw4w9WgXcQ"],
    ["web-again", WEB_CONTENT_ID, "https://memex.garden/"],
    ["pdf", PDF_CONTENT_ID, "file:///paper.pdf"],
  ]);
  expect(projection.content.at(-1)?.pdfSourceUploadId).toBe("upload-1");
  expect(projection.skipped).toEqual({
    content_without_usable_locator: 1,
    tag_without_name: 1,
    tag_connection_without_tag: 1,
    tag_connection_without_content: 1,
    list_entry_without_resolved_target: 1,
    annotation_without_resolved_parent: 1,
    annotation_without_semantic_content: 1,
    annotation_tag_without_annotation: 1,
    annotation_list_entry_without_resolved_target: 1,
  });

  const [highlight, screenshot] = projection.annotations;
  expect(highlight).toMatchObject({
    text: "Note",
    selector: {
      metadata: {
        quote: "Highlight",
        prefix: "before",
        suffix: "after",
        start: 1,
        end: 10,
        position: { strategy: "hyp-anchoring" },
      },
    },
    content: {
      content: [
        {
          type: "memex-reference",
          attrs: { contentId: highlight.selector?.id },
        },
        { type: "paragraph", content: [{ type: "text", text: "Note" }] },
      ],
    },
  });
  expect(screenshot.images).toMatchObject([
    { sourceId: "imagePng", startTime: 42 },
  ]);
  expect(JSON.stringify(screenshot.content)).toContain(
    `"contentId":"${screenshot.images?.[0].selectorId}"`,
  );
});

it("prefers the remote address of a PDF over its V1 upload", async () => {
  const backend = new TestMigrationBackend();
  backend.addDocument("personalContentMetadata", "paper", {
    canonicalUrl: "https://memex.cloud/ct/paper.pdf",
  });
  const pdf = {
    personalContentMetadata: "paper",
    format: "pdf",
    fingerprint: "b".repeat(32),
  };
  backend.addDocument("personalContentLocator", "upload", {
    ...pdf,
    location: "upload-2",
    locationScheme: "upload-storage-v1",
  });
  expect((await project(backend)).content).toMatchObject([
    { url: "file:///memex-v1/paper.pdf", pdfSourceUploadId: "upload-2" },
  ]);

  backend.addDocument("personalContentLocator", "remote", {
    ...pdf,
    location: "https://arxiv.org/pdf/1706.03762",
    locationType: "remote",
  });
  expect((await project(backend)).content).toMatchObject([
    { url: "https://arxiv.org/pdf/1706.03762", pdfSourceUploadId: null },
  ]);
});

it("reports a representative part of the library", async () => {
  const backend = new TestMigrationBackend();
  addLibraryDocuments(backend);
  const projection = selectRepresentativeProjection(await project(backend), 1);
  expect(projection.content.map((item) => item.sourceId)).toEqual([
    "web",
    "video",
    "pdf",
  ]);

  expect(buildMemexV1DryRunReport(projection)).toMatchObject({
    projectedCounts: {
      content: 3,
      tags: 3,
      annotations: 4,
      contentTagRelationships: 2,
      annotationTagRelationships: 2,
    },
    representativeContentTypes: { pdf: 1, web: 1, youtube: 1 },
    historicalDateRange: {
      min: "2023-11-14T22:13:20.000Z",
      max: "2023-11-14T22:18:20.000Z",
    },
    relationshipCoverage: {
      contentTags: true,
      listTags: true,
      annotations: true,
      selectors: true,
    },
    structuralErrors: [],
  });
});
