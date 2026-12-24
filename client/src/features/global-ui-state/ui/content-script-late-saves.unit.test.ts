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
  const { sql, cloud, firstUser } = app;
  app.contentExtraction.setPageContent({
    cleanedHtml: "<html><body><p>Memex</p></body></html>",
    innerText: "Memex",
  });
  const requested = Promise.withResolvers<void>();
  const answer = Promise.withResolvers<void>();
  onTestFinished(() => answer.resolve());
  // The server stores the page when the test lets it answer.
  cloud.setMockResponse(
    "save-content-entity",
    async ({ data }: SaveContentInput) => {
      requested.resolve();
      await answer.promise;
      // The server keeps the HTML outside the metadata.
      const { rows } = await sql.query<{ id: string }>(
        "insert into public.content_entities (type, external_id, metadata) values ('web', $1, $2::jsonb - 'html') returning id",
        [data.external_id, JSON.stringify(data)],
      );
      await sql.query(
        "insert into public.user_content_entities (user_id, content_id, content_type) values ($1, $2, 'web')",
        [firstUser.id, rows[0].id],
      );
      const entity = { ...data, id: rows[0].id };
      return { entity, entities: [entity], isNew: true };
    },
  );
  return {
    ...app,
    requested: requested.promise,
    answer,
    storedEntities: async () => {
      const { rows } = await sql.query<{ type: string; url: string }>(
        `select content.type, content.metadata->>'url' as url
           from public.user_content_entities library
           join public.content_entities content on content.id = library.content_id
          where library.user_id = $1`,
        [firstUser.id],
      );
      return rows;
    },
  };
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
    logic.setUserEntitlementsState(spent);
    const save = logic.saveCurrentPageAndWait();
    await app.requested;
    if (stopped) await logic.cleanup();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    onTestFinished(() => {
      vi.useRealTimers();
    });

    app.answer.resolve();
    await save;
    expect(await app.storedEntities()).toEqual([
      { type: "web", url: PAGE_URL },
    ]);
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
    .mockReturnValue(read.promise);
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
  expect(await app.storedEntities()).toEqual([]);
}, 30000);
