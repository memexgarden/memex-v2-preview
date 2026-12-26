import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  PdfAnnotationSubtype,
  type PdfAnnotationObject,
} from "@embedpdf/models";
import type { RenderCapability } from "@embedpdf/react-pdf-viewer";
import { expect, it, vi } from "vitest";
import { mapImageContentIdDeterministic } from "@app/common/features/core/utils/content/content-id-policy";
import { ONE_PIXEL_PNG } from "@/features/global-ui-state/ui/test-fixtures/cloud-call-watch";
import {
  runOnTestServer,
  setupSharedReadApp,
} from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { persistSelectedEmbedPdfAnnotationAppearance } from "./embedpdf-annotation-appearance-save";
import { saveEmbedPdfPaintedAnnotationSelector } from "./embedpdf-selector-save";
import type { PdfRendererContext } from "./pdf-renderer-types";
import {
  createResolvedDocument,
  DOCUMENT_ID,
  highlightAnnotation,
  PDF_ID,
  rect,
  rectangleAnnotation,
} from "./test-fixtures/embedpdf-fakes";

runOnTestServer();

const BLUE = "#A7E8FF";
const GREEN = "#A7FBB2";
const COLOR_IDS = { yellow: 1, green: 2, blue: 3 };

const INITIAL_PNG_BYTES = Buffer.from(ONE_PIXEL_PNG.bytes, "base64");
const MOVED_PNG_BYTES = readFileSync(
  resolve(__dirname, "../../../../../testing/e2e/files/sun-in-x-ray.png"),
);

function createPngRender(bytes: Buffer): RenderCapability {
  return {
    forDocument: () => ({
      renderPageRect: () => ({
        wait: (resolveBlob: (blob: Blob) => void) =>
          resolveBlob(
            new Blob([new Uint8Array(bytes)], { type: ONE_PIXEL_PNG.mimeType }),
          ),
      }),
    }),
  } as unknown as RenderCapability;
}

/** Node decodes no image, so the app uploads the rendered PNG bytes directly. */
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

function inkAnnotation(params: {
  id: string;
  pageIndex: number;
  points: Array<{ x: number; y: number }>;
  strokeWidth: number;
}): PdfAnnotationObject {
  return highlightAnnotation({
    id: params.id,
    type: PdfAnnotationSubtype.INK,
    pageIndex: params.pageIndex,
    rect: rect(
      params.points[0].x,
      params.points[0].y,
      params.points[1].x - params.points[0].x,
      params.points[1].y - params.points[0].y,
    ),
    segmentRects: undefined,
    inkList: [{ points: params.points }],
    strokeWidth: params.strokeWidth,
  });
}

type StoredSelectorMetadata = {
  selector_type?: string;
  color?: number;
  description?: string;
  pageStart?: number;
  pageEnd?: number;
  image_id?: string;
  drawing?: {
    opacity?: number;
    strokes?: Array<{
      points: Array<{ x: number; y: number }>;
      width: number;
    }>;
  };
  position?: {
    selectors?: Array<{
      type: string;
      index?: number;
      strokes?: Array<{
        points: Array<{ x: number; y: number }>;
        width: number;
      }>;
      regions?: Array<{
        pageIndex: number;
        rects: Array<ReturnType<typeof rect>>;
      }>;
    }>;
  };
};

async function setupGeometryApp() {
  const app = await setupSharedReadApp();
  const { globalLogic, sql, firstUser } = app;
  const id = crypto.randomUUID();
  stubFailedImageDecode();

  await sql.query(
    "insert into public.content_entities (id, type, metadata) values ($1, 'pdf', '{}') on conflict (id) do nothing",
    [PDF_ID],
  );
  await sql.query(
    "insert into public.user_content_entities (user_id, content_id, content_type) values ($1, $2, 'pdf')",
    [firstUser.id, PDF_ID],
  );

  const context = {
    globalLogic,
    events: globalLogic.events,
    bgModules: app.bgModules,
    services: app.uiServices,
  } as unknown as PdfRendererContext;

  const readStoredMetadata = async (): Promise<StoredSelectorMetadata> => {
    const { rows } = await sql.query<{ metadata: StoredSelectorMetadata }>(
      "select metadata from public.content_entities where id = $1",
      [id],
    );
    expect(rows).toHaveLength(1);
    return rows[0].metadata;
  };

  return {
    ...app,
    id,
    context,
    resolvedDocument: createResolvedDocument(),
    readStoredMetadata,
  };
}

it.each(["rectangle", "ink"] as const)(
  "persists %s geometry updates without overwriting a concurrent color and applies an explicit color",
  async (kind) => {
    const app = await setupGeometryApp();
    const initialAnnotation =
      kind === "rectangle"
        ? rectangleAnnotation({
            id: app.id,
            pageIndex: 2,
            rect: rect(10, 20, 100, 12),
          })
        : inkAnnotation({
            id: app.id,
            pageIndex: 2,
            points: [
              { x: 10, y: 20 },
              { x: 30, y: 32 },
            ],
            strokeWidth: 2,
          });
    const movedAnnotation =
      kind === "rectangle"
        ? rectangleAnnotation({
            id: app.id,
            pageIndex: 3,
            rect: rect(40, 55, 120, 18),
          })
        : inkAnnotation({
            id: app.id,
            pageIndex: 3,
            points: [
              { x: 40, y: 55 },
              { x: 85, y: 70 },
            ],
            strokeWidth: 4,
          });
    const recoloredAnnotation =
      kind === "rectangle"
        ? rectangleAnnotation({
            id: app.id,
            pageIndex: 4,
            rect: rect(60, 75, 90, 22),
          })
        : inkAnnotation({
            id: app.id,
            pageIndex: 4,
            points: [
              { x: 60, y: 75 },
              { x: 95, y: 92 },
            ],
            strokeWidth: 3,
          });

    const initialRender = createPngRender(INITIAL_PNG_BYTES);
    const movedRender = createPngRender(MOVED_PNG_BYTES);

    await saveEmbedPdfPaintedAnnotationSelector({
      annotation: initialAnnotation,
      render: kind === "rectangle" ? initialRender : null,
      documentId: DOCUMENT_ID,
      context: app.context,
      resolvedDocument: app.resolvedDocument,
    });

    const initialStored = await app.readStoredMetadata();
    expect(initialStored.color).toBe(COLOR_IDS.yellow);
    expect(initialStored.pageStart).toBe(3);
    expect(initialStored.pageEnd).toBe(3);

    await persistSelectedEmbedPdfAnnotationAppearance({
      annotations: [initialAnnotation],
      documentId: DOCUMENT_ID,
      context: app.context,
      nativeAnnotationSavePromisesRef: { current: new Map() },
      pendingAnnotationAppearancePatchesRef: { current: new Map() },
      patch: { color: BLUE },
    });
    expect((await app.readStoredMetadata()).color).toBe(COLOR_IDS.blue);

    // Move geometry with a stale annotation color and no explicit appearance patch.
    await saveEmbedPdfPaintedAnnotationSelector({
      annotation: movedAnnotation,
      render: kind === "rectangle" ? movedRender : null,
      documentId: DOCUMENT_ID,
      context: app.context,
      resolvedDocument: app.resolvedDocument,
    });

    const movedStored = await app.readStoredMetadata();
    expect(movedStored.color).toBe(COLOR_IDS.blue);
    expect(movedStored.pageStart).toBe(4);
    expect(movedStored.pageEnd).toBe(4);
    expect(movedStored.description).toBe(initialStored.description);
    expect(movedStored.position).not.toEqual(initialStored.position);
    expect(movedStored.position?.selectors).toEqual(
      expect.arrayContaining([{ type: "PageSelector", index: 3 }]),
    );
    if (kind === "rectangle") {
      const expectedMovedImageId = await mapImageContentIdDeterministic({
        bytesBase64: MOVED_PNG_BYTES.toString("base64"),
      });
      expect(movedStored.image_id).toBe(expectedMovedImageId);
      expect(movedStored.image_id).not.toBe(initialStored.image_id);
    } else {
      expect(movedStored.drawing?.strokes).toEqual([
        {
          points: [
            { x: 40, y: 55 },
            { x: 85, y: 70 },
          ],
          width: 4,
        },
      ]);
    }

    // Update geometry with an explicit color patch.
    await saveEmbedPdfPaintedAnnotationSelector({
      annotation: recoloredAnnotation,
      render: kind === "rectangle" ? initialRender : null,
      documentId: DOCUMENT_ID,
      context: app.context,
      resolvedDocument: app.resolvedDocument,
      getAppearancePatch: () => ({ color: GREEN }),
    });

    const recoloredStored = await app.readStoredMetadata();
    expect(recoloredStored.color).toBe(COLOR_IDS.green);
    expect(recoloredStored.pageStart).toBe(5);
    expect(recoloredStored.pageEnd).toBe(5);
    expect(recoloredStored.position?.selectors).toEqual(
      expect.arrayContaining([{ type: "PageSelector", index: 4 }]),
    );
  },
  30_000,
);
