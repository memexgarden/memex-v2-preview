import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { beforeAll, describe, expect, test } from "vitest";
import { mapPublicWebContentIdDeterministic } from "@app/common/features/core/utils/content/content-id-policy";
import {
  createTestSaveContentBackend,
  TEST_USER_ID,
} from "./test-save-content-backend";
import { WebFetchFailedError } from "../types";
import { saveContentEntity } from "./save-content-entity-logic";

/** A page of the seed of the landing library. */
const readCapture = (contentEntityId: string) => {
  const folder = new URL(
    `../../../../database/seed/object-storage/content-bodies/${contentEntityId}/html/`,
    import.meta.url,
  );
  return readFileSync(new URL(readdirSync(folder)[0]!, folder), "utf8");
};
const PAGE_HTML = readCapture("7154ecde-adbd-5a3b-8c92-4a58d08eb4f3");
const OTHER_HTML = readCapture("79ef60ad-b4f4-551d-8397-ec70752188aa");
const PAGE_URL = "https://en.wikipedia.org/wiki/Romanesque_art";
const EXTERNAL_ID = "en.wikipedia.org--wiki--Romanesque_art";
const PERSONAL_ID = "5b0c1d2e-3f40-4a51-8b62-7c8d9e0f1a2b";

const LOOKUP = "storage.pageInteractions.findContentInUserLibraryByExternalId";
const READ_BODY = "storage.contentBodies.readBodyEffect";
const DOWNLOAD = "workflow.preparation.applyPublicWebDetectionForTypedSave";
const bodyRef = {
  path: "7154ecde-adbd-5a3b-8c92-4a58d08eb4f3/html/capture.html",
  bytes: Buffer.byteLength(PAGE_HTML),
  sha256: createHash("sha256").update(PAGE_HTML).digest("hex"),
};

let sharedPage: Record<string, unknown>;
let personalPage: Record<string, unknown>;
beforeAll(async () => {
  sharedPage = {
    id: await mapPublicWebContentIdDeterministic({ externalId: EXTERNAL_ID }),
    type: "web",
    url: PAGE_URL,
    external_id: EXTERNAL_ID,
    title: "Romanesque art - Wikipedia",
    public_web_scope: "shared-public-web",
    html_ref: bodyRef,
    status: "indexing-done",
  };
  personalPage = {
    ...sharedPage,
    id: PERSONAL_ID,
    public_web_scope: "user-scoped-web",
  };
});

async function savePage(options: {
  stored?: Record<string, unknown>;
  body?: string | Error;
  data?: object;
  payload?: object;
  needsDownload?: boolean;
  downloadError?: Error;
}) {
  const { stored, body = PAGE_HTML } = options;
  const backend = createTestSaveContentBackend({
    respond: {
      [LOOKUP]: async () => stored,
      [READ_BODY]: async () => {
        if (body instanceof Error) throw body;
        return body;
      },
      "workflow.pageRetrieval.needsDownload": () =>
        options.needsDownload ?? true,
      [DOWNLOAD]: async (entity) => {
        if (options.downloadError) throw options.downloadError;
        return entity;
      },
    },
  });
  const result = await saveContentEntity(
    {
      data: { type: "web", url: PAGE_URL, ...options.data },
      ...options.payload,
    } as never,
    backend.deps,
  );
  return {
    backend,
    result,
    downloads: backend.inputsOf(DOWNLOAD).length,
    writes: backend.inputsOf("storage.pageInteractions.saveContentEntity"),
  };
}

describe("a page that the library of the user has", () => {
  test("is used as it is, also when the client sends other fields", async () => {
    const { result, downloads, writes, backend } = await savePage({
      stored: personalPage,
      data: {
        html: PAGE_HTML,
        title: "Romanesque art",
        public_web_scope: "shared-public-web",
        public_web_detection_evidence: [],
      },
    });

    expect(downloads).toBe(0);
    expect(writes).toEqual([]);
    expect(result.entity).toMatchObject({
      id: PERSONAL_ID,
      title: "Romanesque art - Wikipedia",
      public_web_scope: "user-scoped-web",
    });
    expect(
      backend.inputsOf("storage.pageInteractions.updateContentEntity"),
    ).toEqual([]);
  });

  test("gets only its missing publish date", async () => {
    const published_at = 1_076_000_000_000;
    const { backend } = await savePage({
      stored: sharedPage,
      data: { title: "Romanesque art", published_at },
    });

    expect(
      backend.inputsOf("storage.pageInteractions.updateContentEntity"),
    ).toEqual([
      {
        userId: TEST_USER_ID,
        contentEntityId: sharedPage.id,
        data: { published_at },
      },
    ]);
  });

  test("is looked up for this user, with the sent copy first", async () => {
    const { backend } = await savePage({
      stored: personalPage,
      data: { id: PERSONAL_ID },
    });

    expect(backend.inputsOf(LOOKUP)).toEqual([
      [EXTERNAL_ID, { user_id: TEST_USER_ID, preferredContentId: PERSONAL_ID }],
    ]);
  });
});

describe("the page is retrieved again", () => {
  test.each<[string, () => Parameters<typeof savePage>[0]]>([
    ["when the user does not have it", () => ({})],
    [
      "when the user asks for a retry",
      () => ({ stored: sharedPage, payload: { forceProcessing: true } }),
    ],
    [
      "when the stored page has no body",
      () => ({ stored: { ...sharedPage, html_ref: undefined } }),
    ],
    [
      "when the stored body has almost no text",
      () => ({
        stored: sharedPage,
        body: PAGE_HTML.slice(0, PAGE_HTML.indexOf("<p>")),
      }),
    ],
    [
      "when the stored body cannot be read",
      () => ({ stored: sharedPage, body: new Error("Object not found") }),
    ],
    [
      "when the user reads another text now",
      () => ({ stored: sharedPage, data: { html: OTHER_HTML } }),
    ],
    [
      "when a self-hosted instance gets the page from the browser",
      () => ({
        stored: personalPage,
        data: { html: PAGE_HTML },
        needsDownload: false,
      }),
    ],
    [
      "when the save needs a shared page and the user has a personal copy",
      () => ({
        stored: personalPage,
        payload: { requireSharedWebPage: true },
      }),
    ],
    [
      "when the save needs a shared page and the copy only has its scope",
      () => ({
        stored: { ...personalPage, public_web_scope: "shared-public-web" },
        payload: { requireSharedWebPage: true },
      }),
    ],
  ])("%s", async (_name, options) => {
    const { downloads } = await savePage(options());

    expect(downloads).toBe(1);
  });
});

test("a save that needs a shared page uses the shared copy", async () => {
  const { downloads, result, backend } = await savePage({
    stored: sharedPage,
    data: { id: PERSONAL_ID },
    payload: { requireSharedWebPage: true },
  });

  expect(downloads).toBe(0);
  expect(result.entity.id).toBe(sharedPage.id);
  expect(backend.inputsOf(LOOKUP)).toEqual([
    [EXTERNAL_ID, { user_id: TEST_USER_ID, preferredContentId: sharedPage.id }],
  ]);
});

describe("a retry of a save that failed", () => {
  const retry = { payload: { forceProcessing: true } };
  const offline = new WebFetchFailedError("fetch failed");

  test("uses the stored copy when the site still does not answer", async () => {
    const { downloads, result, writes } = await savePage({
      ...retry,
      stored: personalPage,
      downloadError: offline,
    });

    expect(downloads).toBe(1);
    expect(writes).toEqual([]);
    expect(result.entity).toMatchObject({
      id: PERSONAL_ID,
      public_web_scope: "user-scoped-web",
    });
  });

  test.each<[string, () => Parameters<typeof savePage>[0], string]>([
    [
      "the user does not have the page",
      () => ({ ...retry, downloadError: offline }),
      "fetch failed",
    ],
    [
      "the save needs a shared page and the user has a personal copy",
      () => ({
        payload: { ...retry.payload, requireSharedWebPage: true },
        stored: personalPage,
        downloadError: offline,
      }),
      "fetch failed",
    ],
    [
      "something else than the site failed",
      () => ({
        ...retry,
        stored: personalPage,
        downloadError: new Error("Insufficient credits"),
      }),
      "Insufficient credits",
    ],
  ])("fails when %s", async (_name, options, message) => {
    await expect(savePage(options())).rejects.toThrow(message);
  });
});
