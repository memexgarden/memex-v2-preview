import { Effect } from "effect";
import { expect, it, onTestFinished, vi } from "vitest";
import type { UsageEntitlement } from "@app/common/features/entitlements/storage/types";
import type { SaveContentInput } from "@app/common/features/page-interactions/handlers/types";
import { SAVE_ENTITLEMENTS_REFRESH_DELAY_MS } from "./content-script-save-helpers";
import { setupSharedContentScriptApp } from "./test-fixtures/shared-read-app";

const PAGE_URL = "https://en.wikipedia.org/wiki/Memex";
const IMAGE_URL =
  "https://upload.wikimedia.org/wikipedia/commons/8/87/Vannevar_Bush_portrait.jpg";

/** The content script with the real background and database. Only the server functions are doubles. */
async function setup() {
  const app = await setupSharedContentScriptApp({ url: PAGE_URL });
  app.contentExtraction.setPageContent({
    cleanedHtml: "<html><body><p>Memex</p></body></html>",
    innerText: "Memex",
  });
  const requested = Promise.withResolvers<void>();
  const answer = Promise.withResolvers<void>();
  onTestFinished(() => answer.resolve());
  const requests: SaveContentInput[] = [];
  app.cloud.setMockResponse(
    "save-content-entity",
    async (input: SaveContentInput) => {
      requests.push(input);
      requested.resolve();
      await answer.promise;
      const entity = { ...input.data, id: crypto.randomUUID() };
      return { entity, entities: [entity], isNew: true };
    },
  );
  return { ...app, requests, requested: requested.promise, answer };
}

it.each([{ stopped: false }, { stopped: true }])(
  "gives the credits of the page to the background only while it is open (stopped: $stopped)",
  async ({ stopped }) => {
    const app = await setup();
    const { logic, modules } = app;
    const backgroundCredits = async () =>
      (await modules.auth.getCachedCurrentUser())?.entitlements
        ?.usageBalancePaygMicros;
    const before = await backgroundCredits();
    const spent: UsageEntitlement = {
      ...app.firstUser.entitlements!,
      usageBalancePaygMicros: 99_000_000,
    };
    logic.setUsageEntitlement(spent);
    const save = logic.saveCurrentPageAndWait();
    await app.requested;
    if (stopped) await logic.cleanup();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    onTestFinished(() => {
      vi.useRealTimers();
    });

    app.answer.resolve();
    await save;
    expect(app.requests.map(({ data }) => data.url)).toEqual([PAGE_URL]);
    expect(await backgroundCredits()).toBe(before);
    if (stopped) expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(SAVE_ENTITLEMENTS_REFRESH_DELAY_MS);

    expect(await backgroundCredits()).toBe(
      stopped ? before : spent.usageBalancePaygMicros,
    );
    expect(app.capturedErrors).toEqual([]);
  },
  30000,
);

it("reports a refused image read one time after the page stops", async () => {
  const app = await setup();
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
  expect(app.requests).toEqual([]);
}, 30000);
