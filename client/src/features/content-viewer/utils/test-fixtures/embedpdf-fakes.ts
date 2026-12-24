import { KeyedSavesPlugin } from "@/features/core/logic/keyed-saves-plugin";
import {
  PdfAnnotationSubtype,
  type PdfAnnotationObject,
  type Rect,
} from "@embedpdf/models";
import type {
  AnnotationCapability,
  DocumentManagerCapability,
  PluginRegistry,
} from "@embedpdf/react-pdf-viewer";
import type {
  AnnotationEntity,
  ContentEntity,
  ContentEntityReference,
  PdfContentEntity,
  TextSelectorEntity,
} from "@app/common/features/page-interactions/types";
import type { OptionsContextType } from "@/features/core/live/options-script/types";
import type { ViewerResolvedDocument } from "../../types";
import type { PdfViewerDocument } from "../pdf-resolve";

export const PDF_ID = "33333333-3333-4333-8333-333333333333";
export const DOCUMENT_ID = "document-1";
export const SELECTOR_ID = "11111111-1111-4111-8111-111111111111";
export const OTHER_SELECTOR_ID = "22222222-2222-4222-8222-222222222222";
const USER_ID = "44444444-4444-4444-8444-444444444444";

export function rect(
  x: number,
  y: number,
  width: number,
  height: number,
): Rect {
  return { origin: { x, y }, size: { width, height } };
}

export function highlightAnnotation(
  overrides: Record<string, unknown> = {},
): PdfAnnotationObject {
  return {
    id: SELECTOR_ID,
    type: PdfAnnotationSubtype.HIGHLIGHT,
    pageIndex: 2,
    rect: rect(10, 20, 100, 12),
    segmentRects: [rect(10, 20, 100, 12)],
    color: "#FDFF95",
    strokeColor: "#FDFF95",
    opacity: 1,
    ...overrides,
  } as unknown as PdfAnnotationObject;
}

export function rectangleAnnotation(
  overrides: Record<string, unknown> = {},
): PdfAnnotationObject {
  return highlightAnnotation({
    type: PdfAnnotationSubtype.SQUARE,
    segmentRects: undefined,
    color: "transparent",
    strokeWidth: 4,
    ...overrides,
  });
}

export function textSelector(
  overrides: Partial<TextSelectorEntity> = {},
): TextSelectorEntity {
  return {
    id: SELECTOR_ID,
    type: "selector",
    selector_type: "text_selector",
    target_id: PDF_ID,
    external_id: "https://arxiv.org/pdf/1706.03762v7",
    quote: "Attention is all you need",
    color: 1,
    created_at: 1,
    updated_at: 1,
    position: {
      pdfMarkupType: "highlight",
      selectors: [
        {
          type: "TextRegionSelector",
          regions: [
            {
              coordinateSpace: "pdf-page",
              origin: "top-left",
              units: "points",
              pageIndex: 2,
              rects: [rect(10, 20, 100, 12)],
            },
          ],
        },
      ],
    },
    ...overrides,
  } as TextSelectorEntity;
}

export function note(params: {
  id: string;
  referencedIds: string[];
  userId?: string;
  text?: string;
}): AnnotationEntity {
  return {
    id: params.id,
    type: "annotation",
    user_id: params.userId ?? USER_ID,
    created_at: 1,
    updated_at: 1,
    content: {
      type: "doc",
      content: [
        ...params.referencedIds.map((contentId) => ({
          type: "memex-reference",
          attrs: { contentId },
        })),
        ...(params.text
          ? [
              {
                type: "paragraph",
                content: [{ type: "text", text: params.text }],
              },
            ]
          : []),
      ],
    },
  } as unknown as AnnotationEntity;
}

/** One document's annotations, with the state changes of the real plugin scope. */
export function createAnnotationScope(
  annotations: PdfAnnotationObject[],
  selectedIds: string[] = [],
) {
  const objects = new Map(annotations.map((entry) => [entry.id, entry]));
  let selected = [...selectedIds];
  const tracked = (id: string) => {
    const object = objects.get(id);
    return object ? { object, commitState: "synced" } : null;
  };
  const scope = {
    getAnnotations: () => [...objects.keys()].map((id) => tracked(id)!),
    getSelectedAnnotations: () =>
      selected.flatMap((id) => {
        const entry = tracked(id);
        return entry ? [entry] : [];
      }),
    getAnnotationById: tracked,
    createAnnotation: (_pageIndex: number, annotation: PdfAnnotationObject) => {
      objects.set(annotation.id, annotation);
    },
    updateAnnotations: (
      updates: Array<{ id: string; patch: Partial<PdfAnnotationObject> }>,
    ) => {
      for (const { id, patch } of updates) {
        const current = objects.get(id);
        if (current) {
          objects.set(id, { ...current, ...patch } as PdfAnnotationObject);
        }
      }
    },
    deleteAnnotation: (_pageIndex: number, id: string) => {
      objects.delete(id);
    },
    deleteAnnotations: (entries: Array<{ id: string }>) => {
      for (const { id } of entries) {
        objects.delete(id);
      }
    },
    selectAnnotation: (_pageIndex: number, id: string) => {
      selected = [id];
    },
    deselectAnnotation: () => {
      selected = [];
    },
  };
  return {
    scope: scope as unknown as ReturnType<AnnotationCapability["forDocument"]>,
    annotation: (id: string) =>
      ({ ...objects.get(id) }) as Record<string, unknown>,
    ids: () => [...objects.keys()],
    selectedIds: () => selected,
  };
}

/** A registry that offers only the given EmbedPDF capabilities. */
export function createRegistry(
  capabilities: Record<string, unknown>,
): PluginRegistry {
  return {
    getPlugin: (id: string) =>
      id in capabilities ? { provides: () => capabilities[id] } : null,
  } as unknown as PluginRegistry;
}

/** A document manager with one open, active document. */
export function createDocumentManager() {
  return {
    getActiveDocumentId: () => DOCUMENT_ID,
    getOpenDocuments: () => [{ id: DOCUMENT_ID, status: "loaded" }],
  } as unknown as DocumentManagerCapability;
}

export function createResolvedDocument(): ViewerResolvedDocument<
  PdfContentEntity,
  PdfViewerDocument
> {
  return {
    entity: {
      id: PDF_ID,
      type: "pdf",
      title: "Attention Is All You Need",
      url: "https://arxiv.org/pdf/1706.03762v7",
    },
    document: { getBytes: async () => new Uint8Array() },
    sourceUrl: "https://arxiv.org/pdf/1706.03762v7",
  } as unknown as ViewerResolvedDocument<PdfContentEntity, PdfViewerDocument>;
}

/** The reader's app context with an in-memory entity cache and recorded calls. */
export function createReaderContext(
  params: {
    contentEntities?: ContentEntity[];
    pageInteractions?: Record<string, unknown>;
    uploadImage?: () => Promise<{ staged: boolean }>;
  } = {},
) {
  const emitted: Array<Record<string, unknown>> = [];
  const capturedErrors: Array<Record<string, unknown>> = [];
  const savedNotes: Array<{ content: unknown; targetId: string; id: string }> =
    [];
  const deletedNotes: string[] = [];
  const state = {
    user: { id: USER_ID },
    contentEntities: Object.fromEntries(
      (params.contentEntities ?? []).map((entity) => [entity.id, entity]),
    ) as Record<string, ContentEntity>,
    referencesByContentEntityId: {} as Record<
      string,
      { contentEntityIds: ContentEntityReference[]; tagIds: string[] }
    >,
    publicUserProfilesById: {} as Record<string, { color: string }>,
  };
  const globalLogic = {
    state,
    plugins: {
      settings: { state: { settings: null } },
      highlightSaves: new KeyedSavesPlugin(),
    },
    addContentEntitiesToCache: (entities: ContentEntity[]) => {
      state.contentEntities = {
        ...state.contentEntities,
        ...Object.fromEntries(entities.map((entity) => [entity.id, entity])),
      };
    },
    removeViewerSelectorFromCache: (id: string) => {
      const { [id]: _removed, ...rest } = state.contentEntities;
      state.contentEntities = rest;
    },
    mergeReferencesByContentEntityId: (
      references: typeof state.referencesByContentEntityId,
    ) => {
      state.referencesByContentEntityId = {
        ...state.referencesByContentEntityId,
        ...references,
      };
    },
    generateContentId: async () => "note-new",
    saveNoteToPage: async (content: unknown, targetId: string, id: string) => {
      savedNotes.push({ content, targetId, id });
    },
    deleteAnnotation: async (id: string) => {
      deletedNotes.push(id);
      globalLogic.removeViewerSelectorFromCache(id);
    },
  };
  const context = {
    globalLogic,
    events: {
      emitDetached: (event: Record<string, unknown>) => emitted.push(event),
    },
    bgModules: {
      pageInteractions: {
        getContentEntities: async () => [],
        ...params.pageInteractions,
      },
      imageSupport: {
        uploadImage: params.uploadImage ?? (async () => ({ staged: true })),
      },
      errorHandling: {
        events: {
          emitDetached: (event: Record<string, unknown>) =>
            capturedErrors.push(event),
        },
      },
    },
    services: { logger: { error: () => undefined } },
  } as unknown as OptionsContextType;
  return {
    context,
    state,
    emitted,
    capturedErrors,
    savedNotes,
    deletedNotes,
  };
}
