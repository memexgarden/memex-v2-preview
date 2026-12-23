// @vitest-environment happy-dom
import { locks } from "node:worker_threads";
import { afterEach, expect, it, vi } from "vitest";
import { EventEmitter } from "@app/common/features/core/events/event-emitter";
import { CryptoService } from "@app/common/features/core/services/crypto-service";
import type { CoreBackgroundModules } from "@/features/core/live/background-worker/types";
import { AnnotationHighlightingService } from "@/features/annotations/services/annotation-highlighting-service";
import { HighlightDom } from "@/features/annotations/utils/highlight-dom";
import {
  buildPageEntity,
  buildTestUser,
  setupGlobalUILogicTest,
} from "@/features/global-ui-state/ui/test-fixtures/global-ui-harness";
import { createTestImageSupportBackground } from "@/features/images/logic/test-image-support-background";
import { makePageInteractionsRpc } from "@/features/page-interactions/logic/test-page-interactions-rpc";
import { HighlightingTooltipLogic } from "./logic";
import { clearDocument } from "./test-highlighting-tooltip";

const PAGE = buildPageEntity("page-1", { external_id: "page-external" });

/**
 * The real tooltip, global UI Logic, highlight service and background Logic.
 * The doubles are the Memex server, which keeps the saves that it accepts, and
 * the request for the image of the page.
 */
async function setup() {
  const background = makePageInteractionsRpc(undefined, locks);
  const saves: Record<string, unknown>[] = [];
  background.callFunction.mockImplementation(async (_name, input) => {
    saves.push(input as Record<string, unknown>);
    return { entities: [] };
  });
  const imageSupport = createTestImageSupportBackground({ userId: "u" });
  const { globalLogic, services, bgModules, logger } =
    await setupGlobalUILogicTest({
      initialUser: buildTestUser({ id: "u" }),
      modules: {
        pageInteractions: background.logic,
        imageSupport: imageSupport.logic,
        errorHandling: { events: new EventEmitter(), remoteInterface: {} },
        onboarding: { events: new EventEmitter(), remoteInterface: {} },
      } as unknown as CoreBackgroundModules,
    });
  const highlights = new AnnotationHighlightingService({
    dom: new HighlightDom({ document }, new CryptoService(crypto)),
    logger,
  });
  services.annotations.createHighlightSelector = (...args) =>
    highlights.createHighlightSelector(...args);
  globalLogic.addContentEntitiesToCache([PAGE]);
  globalLogic.setState({
    currentContentEntity: PAGE.id,
    pageReadyForStorageOps: true,
  });
  const errors: string[] = [];
  globalLogic.events.listen((event) => {
    if (event.type === "showError") errors.push(event.message);
  });
  const tooltip = new HighlightingTooltipLogic({
    services,
    storage: {},
    bgModules,
    globalLogic,
    initialInputs: { events: globalLogic.events },
  } as never);
  await tooltip.initialize();
  return { tooltip, services, saves, images: imageSupport.images, errors };
}

function pictureRange(): Range {
  const paragraph = document.createElement("p");
  paragraph.innerHTML = 'Image <img src="/picture.png" alt="Chart">';
  document.body.appendChild(paragraph);
  const range = document.createRange();
  range.selectNodeContents(paragraph);
  return range;
}

afterEach(() => {
  clearDocument();
  vi.unstubAllGlobals();
});

it("stores the highlight, its image and its note after the tooltip closes", async () => {
  const { tooltip, services, saves, images, errors } = await setup();
  const requested = Promise.withResolvers<void>();
  const picture = Promise.withResolvers<{
    bytesBase64: string;
    mimeType: string;
  }>();
  services.contentExtraction.fetchImage = () => {
    requested.resolve();
    return picture.promise;
  };

  const saving = tooltip.createHighlight({ range: pictureRange() });
  await requested.promise;
  await tooltip.cleanup();
  expect(saves).toEqual([]);
  picture.resolve({ bytesBase64: "aW1hZ2U=", mimeType: "image/png" });
  await saving;

  await vi.waitFor(() => expect(images.size).toBe(1));
  const [[imageId, image]] = images;
  expect(image).toMatchObject({
    bytesBase64: "aW1hZ2U=",
    description: "Chart",
  });
  expect(saves).toHaveLength(1);
  const [reference] = saves[0].unsavedReferences as {
    clientReferenceId: string;
    entity: Record<string, unknown>;
  }[];
  expect(reference.entity).toMatchObject({
    type: "selector",
    target_id: PAGE.id,
  });
  expect(JSON.stringify(reference.entity.content)).toContain(imageId);
  expect(saves[0].data).toMatchObject({
    type: "annotation",
    content: {
      content: [
        {
          type: "memex-reference",
          attrs: { contentId: reference.clientReferenceId },
        },
      ],
    },
  });
  expect(errors).toEqual([]);
});
