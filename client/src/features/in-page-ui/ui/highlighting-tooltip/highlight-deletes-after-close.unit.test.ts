// @vitest-environment happy-dom
import { locks } from "node:worker_threads";
import { afterEach, expect, it, vi } from "vitest";
import { EventEmitter } from "@app/common/features/core/events/event-emitter";
import { CryptoService } from "@app/common/features/core/services/crypto-service";
import type { DeleteContentEntityInput } from "@app/common/features/page-interactions/handlers/types";
import type { CoreBackgroundModules } from "@/features/core/live/background-worker/types";
import { AnnotationHighlightingService } from "@/features/annotations/services/annotation-highlighting-service";
import { HighlightDom } from "@/features/annotations/utils/highlight-dom";
import {
  buildPageEntity,
  buildTestUser,
  setupGlobalUILogicTest,
} from "@/features/global-ui-state/ui/test-fixtures/global-ui-harness";
import { makePageInteractionsRpc } from "@/features/page-interactions/logic/test-page-interactions-rpc";
import { HighlightingTooltipLogic } from "./logic";
import {
  clearDocument,
  keyDown,
  primaryModifier,
  selectText,
} from "./test-highlighting-tooltip";

const PAGE = buildPageEntity("page-1", { external_id: "page-external" });

interface SavedNote {
  data: { id: string };
  unsavedReferences: { clientReferenceId: string }[];
}

/**
 * The real tooltip, global UI Logic, highlight service and background Logic.
 * Only the Memex server is a double. It keeps the ids of the stored notes and
 * highlights, and `beforeDelete` can hold or refuse a delete.
 */
async function setup() {
  const background = makePageInteractionsRpc(undefined, locks);
  const stored = new Set<string>();
  const server = { beforeDelete: async (_id: string): Promise<void> => {} };
  background.callFunction.mockImplementation(async (name, input) => {
    if (name === "save-content-entity") {
      const note = input as SavedNote;
      stored.add(note.data.id);
      for (const reference of note.unsavedReferences) {
        stored.add(reference.clientReferenceId);
      }
      return { entities: [] };
    }
    const target = input as DeleteContentEntityInput;
    const id =
      target.kind === "annotation"
        ? target.annotationId
        : target.kind === "selector"
          ? target.selectorId
          : target.pageId;
    await server.beforeDelete(id);
    stored.delete(id);
    return {};
  });
  const { globalLogic, services, bgModules, logger } =
    await setupGlobalUILogicTest({
      initialUser: buildTestUser({ id: "u" }),
      modules: {
        pageInteractions: background.logic,
        errorHandling: { events: new EventEmitter(), remoteInterface: {} },
        onboarding: { events: new EventEmitter(), remoteInterface: {} },
      } as unknown as CoreBackgroundModules,
    });
  const dom = new HighlightDom({ document }, new CryptoService(crypto));
  const renderer = new AnnotationHighlightingService({ dom, logger });
  Object.assign(services.annotations, {
    renderHighlights: renderer.renderHighlights.bind(renderer),
    createHighlightSelector: renderer.createHighlightSelector.bind(renderer),
    findHighlightsByContentId: dom.findHighlightsByContentId.bind(dom),
    removeHighlights: dom.removeHighlights.bind(dom),
    selectHighlight: dom.selectHighlight.bind(dom),
  });
  globalLogic.addContentEntitiesToCache([PAGE]);
  globalLogic.activateViewerContent(PAGE.id, { readyForStorageOps: true });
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
  /** Highlights the text and returns the ids of the stored note and highlight. */
  const highlight = async (text: string) => {
    const before = new Set(stored);
    await tooltip.createHighlight({ range: selectText(text).range });
    const [noteId, selectorId] = [...stored].filter((id) => !before.has(id));
    return { noteId, selectorId };
  };
  return { tooltip, globalLogic, stored, server, errors, highlight };
}

afterEach(() => clearDocument());

it("deletes the stored highlight and its note after the tooltip closes", async () => {
  const { tooltip, globalLogic, stored, server, errors, highlight } =
    await setup();
  const { noteId, selectorId } = await highlight("Selected words");
  expect([...stored]).toEqual([noteId, selectorId]);
  await tooltip.handleHighlightClick({ contentId: selectorId });
  expect(tooltip.state.clickedSelectorId).toBe(selectorId);
  const started = Promise.withResolvers<void>();
  const answer = Promise.withResolvers<void>();
  server.beforeDelete = () => {
    started.resolve();
    return answer.promise;
  };

  void tooltip.deleteHighlight();
  await started.promise;
  await tooltip.cleanup();
  answer.resolve();

  await vi.waitFor(() => expect([...stored]).toEqual([]));
  await vi.waitFor(() =>
    expect(globalLogic.state.contentEntities[selectorId]).toBeUndefined(),
  );
  expect(globalLogic.state.contentEntities[noteId]).toBeUndefined();
  expect(errors).toEqual([]);
});

it("deletes each undone highlight at close and reports the refused one", async () => {
  const { tooltip, stored, server, errors, highlight } = await setup();
  const first = await highlight("Selected words");
  const second = await highlight("More words");
  keyDown("z", primaryModifier());
  keyDown("z", primaryModifier());
  expect(tooltip.state.pendingDeletes).toHaveLength(2);
  expect(stored).toContain(first.noteId);
  // The undo deletes the last highlight first.
  server.beforeDelete = async (id) => {
    if (id === second.noteId) throw new Error("offline");
  };

  await tooltip.cleanup();

  await vi.waitFor(() =>
    expect(errors).toEqual(["Could not delete highlights."]),
  );
  expect(stored).not.toContain(first.noteId);
  expect(stored).toContain(second.noteId);
});
