import type {
  KindleClippingEntry,
  KindleClippingsBookExport,
} from "@app/common/features/kindle-clippings/types";
import type {
  AnnotationEntity,
  BookContentEntity,
  ContentEntity,
  SelectorEntity,
} from "@app/common/features/page-interactions/types";
import { toContentEntityReferences } from "@app/common/features/page-interactions/types";
import { normalizeContentEntityOriginDate } from "@app/common/features/core/utils/content/content-entity-origin-date";
import type { JSONContent } from "@app/common/features/core/types/tiptap-json-content";
import { EventEmitter } from "@app/common/features/core/events/event-emitter";
import { normalizeDateFromFreeText } from "@app/common/features/core/utils/normalize-date-from-free-text";
import type { ExtUIContextType } from "@/features/core/live/ui/types";
import type { ExtUICapabilities } from "@/features/core/live/ui/ui-capabilities";
import type { ImageSupportBackgroundRemoteInterface } from "@/features/images/logic/types";
import type { KindleResultEntities } from "../ui/kindle-clippings-tool-landing-types";

const CARD_TIMESTAMP = 0;

export const EMPTY_RESULT_ENTITIES: KindleResultEntities = {
  bookEntities: {},
  clippingEntitiesByBookKey: {},
  contentEntitiesById: {},
  referencesByContentEntityId: {},
};

const RESULT_CARD_EVENTS = new EventEmitter();

const RESULT_CARD_STATE = {
  contentEntities: {},
  currentContentEntity: undefined,
  referencesByContentEntityId: {},
  user: undefined,
};

const RESULT_CARD_GLOBAL_LOGIC = {
  state: RESULT_CARD_STATE,
  plugins: {},
  events: RESULT_CARD_EVENTS,
  addContentEntitiesToCache: () => {},
  openVideoMiniPlayer: () => {},
  registerOverlay: () => {},
  unregisterOverlay: () => {},
  getOverlayZIndex: () => undefined,
};

export function buildKindleResultCardContext(
  contentEntitiesById: Record<string, ContentEntity>,
  imageSupport: Pick<
    ImageSupportBackgroundRemoteInterface,
    "fetchImage"
  > | null,
  uiCapabilities: ExtUICapabilities,
): ExtUIContextType {
  return {
    uiCapabilities,
    events: RESULT_CARD_EVENTS,
    globalState: {
      ...RESULT_CARD_STATE,
      contentEntities: contentEntitiesById,
    },
    globalLogic: {
      ...RESULT_CARD_GLOBAL_LOGIC,
      state: {
        ...RESULT_CARD_STATE,
        contentEntities: contentEntitiesById,
      },
    },
    bgModules: imageSupport ? { imageSupport } : {},
    services: {},
  } as unknown as ExtUIContextType;
}

function buildBookCardEntity(
  book: KindleClippingsBookExport,
): BookContentEntity & { unsaved: true } {
  return {
    id: `kindle-book:${book.clientBookKey}`,
    created_at: CARD_TIMESTAMP,
    updated_at: CARD_TIMESTAMP,
    type: "book",
    title: book.title,
    authors: book.authors,
    subtitle: book.subtitle,
    publisher: book.publisher,
    published_at: normalizeContentEntityOriginDate(book.published_date),
    page_count: book.page_count,
    language: book.language,
    categories: book.categories,
    description: book.description,
    isbn_10: book.isbn_10,
    isbn_13: book.isbn_13,
    cover_url: book.cover_url,
    source_identity: "kindle",
    google_books: book.google_books,
    open_library: book.open_library,
    external_id: book.clientBookKey,
    unsaved: true,
  };
}

function getClippingCreatedAt(clipping: KindleClippingEntry): number {
  return normalizeDateFromFreeText(clipping.addedOn ?? null) ?? CARD_TIMESTAMP;
}

function buildClippingSelectorEntity(input: {
  clipping: KindleClippingEntry;
  bookEntity: BookContentEntity & { unsaved: true };
}): SelectorEntity & { unsaved: true } {
  const { clipping, bookEntity } = input;
  const fallbackText = clipping.rawMetadata.trim();
  const quote = clipping.content?.trim() || fallbackText || clipping.type;
  const createdAt = getClippingCreatedAt(clipping);

  return {
    id: `kindle-selector:${clipping.id}`,
    created_at: createdAt,
    updated_at: createdAt,
    type: "selector",
    selector_type: "text_selector",
    target_id: bookEntity.id,
    target_entity: bookEntity,
    quote,
    color: 1,
    ...(clipping.pageStart != null ? { page_number: clipping.pageStart } : {}),
    unsaved: true,
  };
}

function buildMemexReferenceContent(selectorId: string): JSONContent {
  return {
    type: "doc",
    content: [
      {
        type: "memex-reference",
        attrs: { contentId: selectorId },
      },
    ],
  };
}

function buildAnnotationCardEntity(input: {
  clipping: KindleClippingEntry;
  selectorEntity: SelectorEntity;
}): AnnotationEntity & { unsaved: true } {
  const { clipping, selectorEntity } = input;
  const fallbackText = clipping.rawMetadata.trim();
  const text = clipping.content?.trim() || fallbackText || clipping.type;
  const createdAt = getClippingCreatedAt(clipping);

  return {
    id: `kindle-clipping:${clipping.id}`,
    created_at: createdAt,
    updated_at: createdAt,
    type: "annotation",
    content: buildMemexReferenceContent(selectorEntity.id),
    text,
    reference_content_ids: [selectorEntity.id],
    unsaved: true,
  };
}

export function buildKindleResultEntities(
  books: KindleClippingsBookExport[],
): KindleResultEntities {
  const bookEntities: KindleResultEntities["bookEntities"] = {};
  const clippingEntitiesByBookKey: KindleResultEntities["clippingEntitiesByBookKey"] =
    {};
  const contentEntitiesById: KindleResultEntities["contentEntitiesById"] = {};
  const referencesByContentEntityId: KindleResultEntities["referencesByContentEntityId"] =
    {};

  for (const book of books) {
    const bookEntity = buildBookCardEntity(book);
    bookEntities[book.clientBookKey] = bookEntity;
    contentEntitiesById[bookEntity.id] = bookEntity;
    clippingEntitiesByBookKey[book.clientBookKey] = [];

    for (const clipping of book.highlights) {
      const selectorEntity = buildClippingSelectorEntity({
        clipping,
        bookEntity,
      });
      const annotationEntity = buildAnnotationCardEntity({
        clipping,
        selectorEntity,
      });

      contentEntitiesById[selectorEntity.id] = selectorEntity;
      contentEntitiesById[annotationEntity.id] = annotationEntity;
      referencesByContentEntityId[annotationEntity.id] = {
        contentEntityIds: toContentEntityReferences([selectorEntity.id]),
        tagIds: [],
      };
      clippingEntitiesByBookKey[book.clientBookKey].push({
        clipping,
        entity: annotationEntity,
      });
    }
  }

  return {
    bookEntities,
    clippingEntitiesByBookKey,
    contentEntitiesById,
    referencesByContentEntityId,
  };
}
