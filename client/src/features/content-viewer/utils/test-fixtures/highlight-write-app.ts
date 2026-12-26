import { vi } from "vitest";
import type { RenderCapability } from "@embedpdf/react-pdf-viewer";
import type { TextSelectorEntity } from "@app/common/features/page-interactions/types";
import type {
  PdfRendererContext,
  PendingEmbedPdfAnnotationAppearancePatch,
} from "../pdf-renderer-types";
import {
  ONE_PIXEL_PNG,
  watchCloudCalls,
} from "@/features/global-ui-state/ui/test-fixtures/cloud-call-watch";
import {
  runOnTestServer,
  setupSharedReadApp,
} from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { persistSelectedEmbedPdfAnnotationAppearance } from "../embedpdf-annotation-appearance-save";
import { deleteSelectorOfDeletedEmbedPdfAnnotation } from "../embedpdf-annotation-deletion";
import { saveEmbedPdfPaintedAnnotationSelector } from "../embedpdf-selector-save";
import {
  createResolvedDocument,
  DOCUMENT_ID,
  highlightAnnotation,
  PDF_ID,
  rectangleAnnotation,
  textSelector,
} from "./embedpdf-fakes";

runOnTestServer();

export const BLUE = "#A7E8FF";
export const GREEN = "#A7FBB2";
export const COLOR_IDS = { stored: 1, green: 2, blue: 3 };

export const place = (selector: TextSelectorEntity | undefined) =>
  selector?.position?.selectors;

const render = {
  forDocument: () => ({
    renderPageRect: () => ({
      wait: (resolve: (blob: Blob) => void) =>
        resolve(
          new Blob([Buffer.from(ONE_PIXEL_PNG.bytes, "base64")], {
            type: ONE_PIXEL_PNG.mimeType,
          }),
        ),
    }),
  }),
} as unknown as RenderCapability;

/** Node decodes no image, so the app sends the image without compression. */
function stubFailedImageDecode(): void {
  vi.stubGlobal(
    "Image",
    class {
      onerror: (() => void) | null = null;
      set src(_value: string) {
        queueMicrotask(() => this.onerror?.());
      }
    },
  );
}

/**
 * The real app with its background, server and database. Each save and delete
 * of an item waits for the test before it goes to the server.
 */
export async function setupHighlightWrites(options?: {
  isNew?: boolean;
  isRectangle?: boolean;
  signedOut?: boolean;
}) {
  const app = await setupSharedReadApp({ signedOut: options?.signedOut });
  const { globalLogic, sql, firstUser } = app;
  const id = crypto.randomUUID();
  if (options?.isRectangle) stubFailedImageDecode();
  const server = watchCloudCalls(app);
  await sql.query(
    "insert into public.content_entities (id, type, metadata) values ($1, 'pdf', '{}') on conflict (id) do nothing",
    [PDF_ID],
  );
  await sql.query(
    "insert into public.user_content_entities (user_id, content_id, content_type) values ($1, $3, 'pdf'), ($2, $3, 'pdf')",
    [firstUser.id, app.secondUser.id, PDF_ID],
  );
  const highlight = (overrides?: Parameters<typeof highlightAnnotation>[0]) =>
    options?.isRectangle
      ? rectangleAnnotation({ id, ...overrides })
      : highlightAnnotation({ id, ...overrides });
  const moved = () =>
    highlight({
      rect: { origin: { x: 50, y: 60 }, size: { width: 100, height: 12 } },
      segmentRects: [
        { origin: { x: 50, y: 60 }, size: { width: 100, height: 12 } },
      ],
    });

  const storeSelector = async (
    selector: TextSelectorEntity,
    userId = firstUser.id,
  ) => {
    const { id: contentId, type: _type, color, ...metadata } = selector;
    await sql.query(
      "insert into public.content_entities (id, type, metadata, user_id) values ($1, 'selector', $2, $3) on conflict (id) do update set metadata = excluded.metadata",
      // The server keeps the owner only for a selector that nobody else has.
      [
        contentId,
        JSON.stringify(metadata),
        selector.selector_type === "text_selector" ? null : userId,
      ],
    );
    await sql.query(
      "insert into public.user_content_entities (user_id, content_id, content_type, highlight_color) values ($1, $2, 'selector', $3)",
      [userId, contentId, color],
    );
  };
  const removeFromLibrary = () =>
    sql.query(
      "delete from public.user_content_entities where content_id = $1",
      [id],
    );
  const storedColor = async () => {
    const { rows } = await sql.query<{ highlight_color: number }>(
      "select highlight_color from public.user_content_entities where content_id = $1",
      [id],
    );
    return rows[0]?.highlight_color;
  };
  const saves = server.holdEach("save-content-entity");
  const finishSave = async (index = 0) => (await saves.next(index)).release();
  const deletes = server.holdEach("delete-content-entity");
  /** The server deletes what the request names. Returns the request. */
  const finishDelete = async () => {
    const { input, release } = await deletes.next();
    release();
    return input;
  };
  const storedIds = async () => {
    const { rows } = await sql.query<{ content_id: string }>(
      "select content_id from public.user_content_entities where user_id = $1 and content_type = 'selector'",
      [firstUser.id],
    );
    return rows.map((row) => row.content_id);
  };

  if (!options?.isNew) {
    const selector = textSelector({ id });
    await storeSelector(selector);
    globalLogic.addContentEntitiesToCache([selector]);
    globalLogic.mergeReferencesByContentEntityId({
      [PDF_ID]: { contentEntityIds: [{ id }], tagIds: [] },
    });
  }
  const context = {
    globalLogic,
    events: globalLogic.events,
    bgModules: app.bgModules,
    services: app.uiServices,
  } as unknown as PdfRendererContext;

  const messages: string[] = [];
  globalLogic.events.listen((event) => {
    if (event.type === "showError") messages.push(event.message);
  });

  // Each call has its own maps, as a viewer that was closed and opened again.
  const changeAppearance = (
    patch: PendingEmbedPdfAnnotationAppearancePatch,
    pendingSave?: ReturnType<typeof saveEmbedPdfPaintedAnnotationSelector>,
  ) =>
    persistSelectedEmbedPdfAnnotationAppearance({
      annotations: [highlight()],
      documentId: DOCUMENT_ID,
      context,
      nativeAnnotationSavePromisesRef: {
        current: new Map(
          pendingSave ? [[`${DOCUMENT_ID}:${id}`, pendingSave]] : [],
        ),
      },
      pendingAnnotationAppearancePatchesRef: { current: new Map() },
      patch,
    }).then(
      () => "saved",
      () => "failed",
    );
  const changeColor = (
    color: string,
    pendingSave?: ReturnType<typeof saveEmbedPdfPaintedAnnotationSelector>,
  ) => changeAppearance({ color }, pendingSave);
  const saveAnnotation = (
    annotation = highlight(),
    appearancePatch?: PendingEmbedPdfAnnotationAppearancePatch,
  ) =>
    saveEmbedPdfPaintedAnnotationSelector({
      annotation,
      appearancePatch,
      render,
      documentId: DOCUMENT_ID,
      context,
      resolvedDocument: createResolvedDocument(),
    });
  const remove = (pendingDeletes = new Set<string>()) =>
    deleteSelectorOfDeletedEmbedPdfAnnotation({
      annotation: highlight({ custom: { memexSelectorId: id } }),
      context,
      pendingEmbedPdfTextMarkupRecolorsRef: { current: new Map() },
      pendingEmbedPdfSelectorDeletesRef: { current: pendingDeletes },
    });
  const shown = () =>
    globalLogic.state.contentEntities[id] as TextSelectorEntity | undefined;
  return {
    ...app,
    id,
    moved,
    storeSelector,
    saves,
    deletes,
    finishSave,
    finishDelete,
    removeFromLibrary,
    storedColor,
    storedIds,
    changeAppearance,
    changeColor,
    context,
    messages,
    /** How often the logs and the error tracking got the error. */
    countReports: (error: unknown) => ({
      logged: app.logger.entries.filter(
        (entry) => entry.fields?.error === error,
      ).length,
      captured: app.capturedErrors.filter(
        (event) => event.type === "captureError" && event.error === error,
      ).length,
    }),
    saveAnnotation,
    remove,
    shown,
    isReferenced: () =>
      globalLogic.state.referencesByContentEntityId[
        PDF_ID
      ]?.contentEntityIds.some((reference) => reference.id === id) ?? false,
    /** Holds the answer of the next color change. The database has it then. */
    holdColor: () => app.holdNext("user_content_entities"),
    signInOtherAccount: async () => {
      await app.switchTo(app.second);
      globalLogic.acceptAuthenticatedUser(app.secondUser);
      globalLogic.removeViewerSelectorFromCache(id);
    },
  };
}
