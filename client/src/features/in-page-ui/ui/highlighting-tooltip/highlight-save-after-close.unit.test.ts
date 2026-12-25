import { Effect } from "effect";
import { expect, it, vi } from "vitest";
import { CryptoService } from "@app/common/features/core/services/crypto-service";
import { AnnotationHighlightingService } from "@/features/annotations/services/annotation-highlighting-service";
import { HighlightDom } from "@/features/annotations/utils/highlight-dom";
import {
  ONE_PIXEL_PNG,
  watchCloudCalls,
} from "@/features/global-ui-state/ui/test-fixtures/cloud-call-watch";
import {
  buildSavedPage,
  seedOwnNote,
  setupSharedReadApp,
  runOnTestServer,
} from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { HighlightingTooltipLogic } from "./logic";

runOnTestServer();

/** A saved page with the real tooltip, highlight service, background and database. */
async function setup() {
  const app = await setupSharedReadApp();
  for (const name of ["Selection", "Range", "Node", "NodeFilter"] as const)
    vi.stubGlobal(name, window[name]);
  const { globalLogic, uiServices, bgModules } = app;
  const { storedFiles } = watchCloudCalls(app);
  const { page, externalId, note } = await seedOwnNote(app);
  const highlights = new AnnotationHighlightingService({
    dom: new HighlightDom({ document }, new CryptoService(crypto)),
    logger: app.logger,
  });
  uiServices.annotations.createHighlightSelector = (...args) =>
    highlights.createHighlightSelector(...args);
  globalLogic.addContentEntitiesToCache([buildSavedPage(page, externalId)]);
  globalLogic.activateViewerContent(page, { readyForStorageOps: true });
  const errors: string[] = [];
  globalLogic.events.listen((event) => {
    if (event.type === "showError") errors.push(event.message);
  });
  const tooltip = new HighlightingTooltipLogic({
    services: uiServices,
    storage: {},
    bgModules,
    globalLogic,
    initialInputs: { events: globalLogic.events },
  } as never);
  await tooltip.initialize();
  return {
    tooltip,
    services: uiServices,
    page,
    errors,
    files: () => storedFiles(app.first.user.id),
    /** What the database got after the saved page and its note. */
    stored: async () => {
      const { rows } = await app.sql.query<{
        id: string;
        type: string;
        metadata: Record<string, unknown>;
      }>(
        "select id, type, metadata from public.content_entities where id <> all($1)",
        [[page, note]],
      );
      return rows;
    },
  };
}

function pictureRange(): Range {
  const paragraph = document.createElement("p");
  paragraph.innerHTML = 'Image <img src="/picture.png" alt="Chart">';
  document.body.appendChild(paragraph);
  const range = document.createRange();
  range.selectNodeContents(paragraph);
  return range;
}

it("stores the highlight, its image and its note after the tooltip closes", async () => {
  const { tooltip, services, page, stored, errors, files } = await setup();
  const requested = Promise.withResolvers<void>();
  const picture = Promise.withResolvers<{
    bytesBase64: string;
    mimeType: string;
  }>();
  services.contentExtraction.fetchImage = () =>
    Effect.promise(() => {
      requested.resolve();
      return picture.promise;
    });

  const saving = tooltip.createHighlight({ range: pictureRange() });
  await requested.promise;
  await tooltip.cleanup();
  expect(await stored()).toEqual([]);
  picture.resolve({
    bytesBase64: ONE_PIXEL_PNG.bytes,
    mimeType: ONE_PIXEL_PNG.mimeType,
  });
  await saving;

  await vi.waitFor(async () => expect(await stored()).toHaveLength(4));
  const rows = await stored();
  const find = (type: string) => rows.find((row) => row.type === type)!;
  const image = find("image");
  // The server adds a selector for the description of the image.
  const selector = rows.find((row) => row.metadata.target_id === page)!;
  expect(image.metadata).toMatchObject({ description: "Chart" });
  expect(await files()).toMatchObject([ONE_PIXEL_PNG]);
  expect(selector.type).toBe("selector");
  expect(JSON.stringify(selector.metadata.content)).toContain(image.id);
  expect(find("annotation").metadata).toMatchObject({
    content: {
      content: [{ type: "memex-reference", attrs: { contentId: selector.id } }],
    },
  });
  expect(errors).toEqual([]);
}, 30_000);
