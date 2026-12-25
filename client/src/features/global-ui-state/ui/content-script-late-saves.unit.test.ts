import { readFileSync } from "node:fs";
import { Effect } from "effect";
import { expect, it, onTestFinished, vi } from "vitest";
import type { UsageEntitlement } from "@app/common/features/entitlements/storage/types";
import { SAVE_ENTITLEMENTS_REFRESH_DELAY_MS } from "./content-script-save-helpers";
import { watchCloudCalls } from "./test-fixtures/cloud-call-watch";
import {
  answerOutside,
  setupSharedContentScriptApp,
  runOnTestServer,
} from "./test-fixtures/shared-read-app";

runOnTestServer();

const PAGE_URL = "https://en.wikipedia.org/wiki/Memex";
const PDF_FIXTURE =
  "../server/src/features/page-interactions/testing/pdf-fixtures/2406.00693v2";
// The arXiv paper of the shared PDF fixture, with the content that the server read.
const PDF_URL = "https://arxiv.org/pdf/2406.00693v2.pdf";
const [{ type, metadata }] = JSON.parse(
  readFileSync(`${PDF_FIXTURE}/recording.json`, "utf8"),
).expected.contentEntities;
const PDF = { type, title: metadata.title };
const IMAGE_URL =
  "https://upload.wikimedia.org/wikipedia/commons/8/87/Vannevar_Bush_portrait.jpg";

/** The content script with the real background and database. Only the server functions are doubles. */
async function setup(url: string) {
  const app = await setupSharedContentScriptApp({ url });
  app.contentExtraction.setPageContent({
    cleanedHtml: "<html><body><p>Memex</p></body></html>",
    innerText: "Memex",
  });
  const server = watchCloudCalls(app);
  await answerOutside({
    address: PDF_URL,
    body: readFileSync(`${PDF_FIXTURE}/source.pdf`),
    contentType: "application/pdf",
  });
  return { ...app, server };
}

it.each([{ stopped: false }, { stopped: true }])(
  "gives the credits of the page to the background only while it is open (stopped: $stopped)",
  async ({ stopped }) => {
    // The answer to a PDF save is the saved content, so no later read delays it.
    const app = await setup(PDF_URL);
    const { logic, modules, server } = app;
    const backgroundCredits = async () =>
      (await modules.auth.getCachedCurrentUser())?.entitlements
        ?.usageBalancePaygMicros;
    const before = await backgroundCredits();
    const spent: UsageEntitlement = {
      ...app.firstUser.entitlements!,
      usageBalancePaygMicros: 99_000_000,
    };
    logic.setUsageEntitlement(spent);
    const answer = server.holdAnswer("save-content-entity");
    const save = logic.saveCurrentPage();
    await answer.reached;
    if (stopped) await logic.cleanup();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const timers = vi.spyOn(globalThis, "setTimeout");
    onTestFinished(() => {
      vi.useRealTimers();
    });

    answer.release();
    await save;
    expect(await server.saved(app.firstUser.id)).toMatchObject([
      { type: "pdf", metadata: { url: PDF_URL } },
    ]);
    expect(await backgroundCredits()).toBe(before);
    const delays = timers.mock.calls.map(([, delay]) => delay);
    expect(delays.includes(SAVE_ENTITLEMENTS_REFRESH_DELAY_MS)).toBe(!stopped);
    await vi.advanceTimersByTimeAsync(SAVE_ENTITLEMENTS_REFRESH_DELAY_MS);

    expect(await backgroundCredits()).toBe(
      stopped ? before : spent.usageBalancePaygMicros,
    );
    expect(app.capturedErrors).toEqual([]);
  },
  30000,
);

it("reports a refused image read one time after the page stops", async () => {
  const app = await setup(PAGE_URL);
  const { logic, contentExtraction } = app;
  const read = Promise.withResolvers<never>();
  const fetchImage = vi
    .spyOn(contentExtraction, "fetchImage")
    .mockReturnValue(
      Effect.tryPromise({ try: () => read.promise, catch: (error) => error }),
    );
  const save = logic.remoteInterface.contextMenu.saveImage({
    imageUrl: IMAGE_URL,
  });
  await vi.waitFor(() => expect(fetchImage).toHaveBeenCalledOnce());
  await logic.cleanup();

  read.reject(new Error("Image not found"));
  await save;

  expect(app.capturedErrors).toMatchObject([
    {
      type: "captureError",
      error: { message: "Image not found" },
      options: { context: "cs-save-image-failed", errorClass: "red" },
    },
  ]);
  expect(await app.server.saved(app.firstUser.id)).toEqual([]);
}, 30000);
