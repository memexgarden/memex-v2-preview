import type { ContentEntity } from "@app/common/features/page-interactions/types";
import type { ExtUIContextType } from "@/features/core/live/ui/types";
import type { GridCardHeightModelContext } from "./grid-card-height-types";
import type { SearchResultEntity } from "./logic";
import {
  getLoadedGridCardHeightModel,
  getLoadedSearchResultCardsModule,
} from "./prepaint-text-height";
import { isMeasuredGridItemHeight } from "./results-virtual-layout-model";
import {
  SEARCH_RESULTS_LIST_ESTIMATED_ITEM_HEIGHT_PX,
  buildGridItemHeightMeasurementKey,
  estimateSearchResultHeightWithoutModel,
} from "./search-result-height-estimates";
import {
  getEffectiveSearchResultEntity,
  getHydratedSearchResultEntity,
} from "./search-result-scoped-cache";
import type { SearchSnippet } from "./search-logic-types";
import type {
  MeasuredGridItemHeight,
  SearchResultCardOverrides,
  SearchResultsListItem,
  SearchResultsVirtualItem,
} from "./search-result-types";
import {
  SEARCH_RESULTS_GRID_ESTIMATED_ITEM_HEIGHT_PX,
  getSearchResultsGridLoadingSkeletonEstimatedHeightPx,
} from "./search-results-loading-specs";
import { isSearchResultsPromoItem } from "./search-results-promos";
import {
  SEARCH_RESULTS_SECTION_TITLE_HEIGHT_PX,
  isSearchResultsSectionTitle,
} from "./search-results-sections";

/** The values that the card heights depend on and that each card looks up its own entry in. */
type CardLookups = {
  contentEntitiesById: Record<string, ContentEntity>;
  referencesByContentEntityId: NonNullable<
    GridCardHeightModelContext["referencesByContentEntityId"]
  >;
  tagEntitiesById: NonNullable<GridCardHeightModelContext["tagEntitiesById"]>;
  snippetsById: Record<string, SearchSnippet[] | undefined>;
  savingById: Record<string, unknown>;
  forceExpandedById: Record<string, boolean>;
};

/** Everything besides the card itself that its key and height depend on. */
export type SearchResultCardLayoutInputs = CardLookups & {
  resultsViewMode: "list" | "grid";
  cardWidthPx: number;
  query: string;
  previewMode: GridCardHeightModelContext["previewMode"];
  isLoadingTags: boolean;
  currentUserId?: string;
  userId?: string;
  getResultCardOverrides?: (
    entity: SearchResultEntity,
  ) => SearchResultCardOverrides | undefined;
  runtimeConfig: ExtUIContextType["services"]["runtimeConfig"];
  logger: ExtUIContextType["services"]["logger"];
};

type LayoutSources = SearchResultCardLayoutInputs & {
  viewportWidthPx: number | undefined;
  heightModel: ReturnType<typeof getLoadedGridCardHeightModel>;
  cardsModule: ReturnType<typeof getLoadedSearchResultCardsModule>;
};

/** A value that a card read: a whole source, or its entry in a lookup. */
type SourceRead = {
  source: keyof LayoutSources;
  entry?: string;
  value: unknown;
};

type CardLayout = {
  /** The virtualizer's key and the React key: in the grid the measurement key, never the layout, so a resize keeps the cards mounted. */
  key: string;
  /** Names the card and the data that its measured height belongs to. */
  measurementKey: string;
  /** The height comes from the card's data alone, so nothing measures it. */
  isExact: boolean;
  canUseMeasuredHeight: boolean;
  /** The height without a measurement. */
  heightPx: number;
};

type CardRecord = {
  /** The sources that the reads were last compared with. */
  sources: LayoutSources;
  reads: SourceRead[];
  layout: CardLayout;
};

export const getSearchResultsListItemKey = (
  item: SearchResultsListItem,
): string =>
  isSearchResultsPromoItem(item) ? item.renderKey : (item.renderKey ?? item.id);

const readEntry = (lookup: unknown, entry: string): unknown =>
  (lookup as Record<string, unknown> | null | undefined)?.[entry];

/** Gives the sources to the height calculation of one card and records what it reads. */
class SourceReader {
  readonly reads: SourceRead[] = [];

  constructor(private readonly sources: LayoutSources) {}

  value<Source extends keyof LayoutSources>(
    source: Source,
  ): LayoutSources[Source] {
    const value = this.sources[source];
    this.reads.push({ source, value });
    return value;
  }

  lookup<Source extends keyof CardLookups>(
    source: Source,
  ): CardLookups[Source] {
    return new Proxy({} as CardLookups[Source], {
      get: (_target, entry) => {
        if (typeof entry === "symbol") return undefined;
        const value = readEntry(this.sources[source], entry);
        this.reads.push({ source, entry, value });
        return value;
      },
    });
  }
}

function createCardLayout(
  item: SearchResultsListItem,
  itemKey: string,
  reader: SourceReader,
): CardLayout {
  if (isSearchResultsPromoItem(item)) {
    const isTitle = isSearchResultsSectionTitle(item);
    return {
      key: itemKey,
      measurementKey: itemKey,
      isExact: isTitle,
      canUseMeasuredHeight: false,
      heightPx: isTitle
        ? SEARCH_RESULTS_SECTION_TITLE_HEIGHT_PX[item.section]
        : SEARCH_RESULTS_LIST_ESTIMATED_ITEM_HEIGHT_PX,
    };
  }
  const contentEntitiesById = reader.lookup("contentEntitiesById");
  const entity = getEffectiveSearchResultEntity({
    entity: item,
    hydratedEntity: getHydratedSearchResultEntity(item, contentEntitiesById),
  });
  const viewMode = reader.value("resultsViewMode");
  const cardWidthPx = reader.value("cardWidthPx");
  const isGrid = viewMode === "grid";
  const overrides = reader.value("getResultCardOverrides")?.(entity);
  const model = reader
    .value("heightModel")
    ?.computeGridResultCardHeight(entity, {
      cardWidthPx,
      viewportWidthPx: reader.value("viewportWidthPx"),
      query: reader.value("query"),
      previewMode: reader.value("previewMode"),
      snippets: reader.lookup("snippetsById")[entity.id],
      contentEntitiesById,
      referencesByContentEntityId: reader.lookup("referencesByContentEntityId"),
      tagEntitiesById: reader.lookup("tagEntitiesById"),
      isLoadingTags: reader.value("isLoadingTags"),
      currentUserId: reader.value("currentUserId"),
      userId: reader.value("userId"),
      hasCardOverrides:
        overrides?.contentHeader != null ||
        overrides?.footerHeader != null ||
        overrides?.footerActions != null,
      isForceExpanded: reader.lookup("forceExpandedById")[entity.id] === true,
      isSavingEntity: reader.lookup("savingById")[entity.id] === true,
    });
  const isExact = model?.kind === "exact";
  const modelHeightPx =
    isGrid && model != null && Number.isFinite(model.heightPx)
      ? model.heightPx
      : 0;
  const measurementKey = buildGridItemHeightMeasurementKey({
    itemKey,
    effectiveEntity: entity,
  });
  const layout = {
    key: isGrid ? measurementKey : itemKey,
    measurementKey,
    isExact,
    canUseMeasuredHeight: isGrid && !(isExact && modelHeightPx > 0),
  };
  if (modelHeightPx > 0) return { ...layout, heightPx: modelHeightPx };
  // The estimate of a text height measures with the cards module.
  reader.value("cardsModule");
  return {
    ...layout,
    heightPx: estimateSearchResultHeightWithoutModel({
      entity,
      viewMode,
      cardWidthPx,
      runtimeConfig: reader.value("runtimeConfig"),
      logger: reader.value("logger"),
    }),
  };
}

const areSameValues = (left: unknown[], right: unknown[]): boolean =>
  left.length === right.length &&
  left.every((value, index) => Object.is(value, right[index]));

type MeasuredHeights = {
  heightsByKey: Record<string, MeasuredGridItemHeight>;
  layoutKey: string;
};

/** The keys and heights of the list items for one set of sources. */
export type SearchResultCardLayoutReader = {
  /** The virtualizer's key of a list item. */
  keyOf: (listItem: SearchResultsVirtualItem) => string;
  /** The height of a list item. A measured height wins over an estimate. */
  heightOf: (
    listItem: SearchResultsVirtualItem | undefined,
    measured: MeasuredHeights,
  ) => number;
  measurementKeyOf: (item: SearchResultsListItem) => string;
  isExact: (item: SearchResultsListItem) => boolean;
};

/**
 * Keeps the key and the height of each result card. A card gets a new one
 * only when a value that its last calculation read has changed: its own data,
 * an entry of its own in a lookup, or the layout. Checking that reads nothing
 * from the card, so a render of a long list costs the same for each card that
 * did not change, however much data the card holds.
 *
 * The items must be the entities themselves. A tracked proxy would record
 * only the reads of the render that calculated the card.
 */
export class SearchResultCardLayouts {
  private readonly records = new WeakMap<SearchResultsListItem, CardRecord>();
  private latest: {
    inputs: SearchResultCardLayoutInputs;
    sources: LayoutSources;
    reader: SearchResultCardLayoutReader;
  } | null = null;
  private positions: {
    keys: string[];
    heights: number[];
    gapPx: number;
    getItemKey: (index: number) => string | number;
  } | null = null;

  /** Call it in each render: the viewport and the loaded modules can change without an input. */
  read(inputs: SearchResultCardLayoutInputs): SearchResultCardLayoutReader {
    const viewportWidthPx =
      typeof window === "undefined" ? undefined : window.innerWidth;
    const heightModel = getLoadedGridCardHeightModel();
    const cardsModule = getLoadedSearchResultCardsModule();
    const { latest } = this;
    if (
      latest?.inputs === inputs &&
      latest.sources.viewportWidthPx === viewportWidthPx &&
      latest.sources.heightModel === heightModel &&
      latest.sources.cardsModule === cardsModule
    ) {
      return latest.reader;
    }
    const sources = { ...inputs, viewportWidthPx, heightModel, cardsModule };
    const reader: SearchResultCardLayoutReader = {
      keyOf: (listItem) =>
        listItem.kind === "result"
          ? this.layoutOf(listItem.item, sources).key
          : listItem.key,
      heightOf: (listItem, measured) =>
        this.heightOf(listItem, sources, measured),
      measurementKeyOf: (item) => this.layoutOf(item, sources).measurementKey,
      isExact: (item) => this.layoutOf(item, sources).isExact,
    };
    this.latest = { inputs, sources, reader };
    return reader;
  }

  /**
   * The virtualizer keeps the positions of all items while it gets the same
   * function, and calculates them again for a new one. So this returns a new
   * one exactly when an item, a key, a height or the gap changed.
   */
  keepItemKeys(
    keys: string[],
    heights: number[],
    gapPx: number,
  ): (index: number) => string | number {
    const { positions } = this;
    if (
      positions != null &&
      positions.gapPx === gapPx &&
      areSameValues(positions.keys, keys) &&
      areSameValues(positions.heights, heights)
    ) {
      return positions.getItemKey;
    }
    const getItemKey = (index: number) => keys[index] ?? index;
    this.positions = { keys, heights, gapPx, getItemKey };
    return getItemKey;
  }

  private heightOf(
    listItem: SearchResultsVirtualItem | undefined,
    sources: LayoutSources,
    measured: MeasuredHeights,
  ): number {
    if (listItem == null) {
      return sources.resultsViewMode === "grid"
        ? SEARCH_RESULTS_GRID_ESTIMATED_ITEM_HEIGHT_PX
        : SEARCH_RESULTS_LIST_ESTIMATED_ITEM_HEIGHT_PX;
    }
    if (listItem.kind === "grid-pagination-skeleton") {
      return getSearchResultsGridLoadingSkeletonEstimatedHeightPx(
        listItem.skeletonIndex,
        sources.cardWidthPx,
      );
    }
    const layout = this.layoutOf(listItem.item, sources);
    const measurement = layout.canUseMeasuredHeight
      ? measured.heightsByKey[layout.measurementKey]
      : undefined;
    return measurement != null &&
      isMeasuredGridItemHeight(measurement, measured.layoutKey)
      ? measurement.height
      : layout.heightPx;
  }

  private layoutOf(
    item: SearchResultsListItem,
    sources: LayoutSources,
  ): CardLayout {
    const record = this.records.get(item);
    if (record != null) {
      if (record.sources === sources) return record.layout;
      const isCurrent = record.reads.every(({ source, entry, value }) =>
        Object.is(
          entry == null ? sources[source] : readEntry(sources[source], entry),
          value,
        ),
      );
      if (isCurrent) {
        record.sources = sources;
        return record.layout;
      }
    }
    const reader = new SourceReader(sources);
    const layout = createCardLayout(
      item,
      getSearchResultsListItemKey(item),
      reader,
    );
    this.records.set(item, { sources, reads: reader.reads, layout });
    return layout;
  }
}
