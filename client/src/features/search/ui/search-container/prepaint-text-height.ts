import { Effect } from 'effect'
import { lazySearchResultCards } from '@/ui-scripts/lazy-ui-modules'
import type {
    GridCardHeightModelContext,
    GridCardHeightResult,
} from './grid-card-height-model'
import type { SearchResultEntity } from './logic'

export type {
    GridCardHeightModelContext,
    GridCardHeightResult,
} from './grid-card-height-model'

type GridCardHeightModelModule = typeof import('./grid-card-height-model')

let gridCardHeightModelPromise: Promise<GridCardHeightModelModule> | null = null
let loadedGridCardHeightModel: GridCardHeightModelModule | null = null

/**
 * Loads the pure-TS grid card height model (`@chenglou/pretext` + per-type
 * specs, zero React/UI components) in a small dedicated chunk so exact heights
 * are ready before results arrive and share pretext caches with result cards.
 */
export const loadGridCardHeightModel =
    (): Promise<GridCardHeightModelModule> => {
        if (loadedGridCardHeightModel != null) {
            return Promise.resolve(loadedGridCardHeightModel)
        }
        gridCardHeightModelPromise ??= import('./grid-card-height-model')
            .then((module) => {
                loadedGridCardHeightModel = module
                return module
            })
            .catch((error) => {
                gridCardHeightModelPromise = null
                throw error
            })
        return gridCardHeightModelPromise
    }

/**
 * The search results pane renders its cards once this resolves, so it also
 * waits for the grid card height model. Cards that render before the model
 * mount without exact heights, and the grid measures each row in the DOM and
 * again once the model arrives. A failed model load does not hold the cards:
 * SearchGridPaginationBatchLogic reports it, and the grid measures rows in
 * the DOM.
 */
export const loadSearchResultCardsModule = () =>
    Effect.runPromise(
        Effect.all(
            [
                Effect.tryPromise({
                    try: () => lazySearchResultCards.load(),
                    catch: (error) => error,
                }),
                Effect.ignore(
                    Effect.tryPromise({
                        try: () => loadGridCardHeightModel(),
                        catch: (error) => error,
                    }),
                ),
            ],
            { concurrency: 'unbounded' },
        ).pipe(Effect.map(([module]) => module)),
    )

export const getLoadedGridCardHeightModel =
    (): GridCardHeightModelModule | null => loadedGridCardHeightModel

/**
 * Cards that another surface loaded count for the pane only with the height
 * model, so the pane does not skip `loadSearchResultCardsModule`.
 */
export const getLoadedSearchResultCardsModule = () =>
    loadedGridCardHeightModel == null ? null : lazySearchResultCards.getLoaded()

export const computeLoadedGridResultCardHeight = (
    entity: SearchResultEntity,
    context: GridCardHeightModelContext,
): GridCardHeightResult | null =>
    loadedGridCardHeightModel?.computeGridResultCardHeight(entity, context) ??
    null

export const warmLoadedGridCardHeights = (
    entities: ReadonlyArray<SearchResultEntity>,
    getContext: (entity: SearchResultEntity) => GridCardHeightModelContext,
): void => {
    loadedGridCardHeightModel?.warmGridCardHeights(entities, getContext)
}

export function hasExactGridResultItemHeight<Item>(
    item: Item,
    isPromoItem: (item: Item) => item is Exclude<Item, SearchResultEntity>,
    getEffectiveEntity: (item: Item) => SearchResultEntity | undefined,
    getContext: (entity: SearchResultEntity) => GridCardHeightModelContext,
): boolean {
    if (isPromoItem(item)) {
        return false
    }
    const entity = item as Extract<Item, SearchResultEntity>
    const effectiveEntity = getEffectiveEntity(item) ?? entity
    const result = computeLoadedGridResultCardHeight(
        effectiveEntity,
        getContext(effectiveEntity),
    )
    return result?.kind === 'exact'
}

export function warmUpcomingGridResultHeights<Item>(
    resultsViewMode: string,
    resultVirtualListItems: ReadonlyArray<{ item: Item }>,
    isPromoItem: (item: Item) => item is Exclude<Item, SearchResultEntity>,
    getEffectiveEntity: (item: Item) => SearchResultEntity | undefined,
    getContext: (entity: SearchResultEntity) => GridCardHeightModelContext,
): void {
    if (resultsViewMode !== 'grid') {
        return
    }
    const entities: SearchResultEntity[] = []
    for (const { item } of resultVirtualListItems) {
        if (!isPromoItem(item)) {
            const entity = item as Extract<Item, SearchResultEntity>
            entities.push(getEffectiveEntity(item) ?? entity)
        }
    }
    warmLoadedGridCardHeights(entities, getContext)
}

export const estimatePrepaintTextHeightPx = ({
    text,
    widthPx,
    preserveLineBreaks = false,
    collapsedLineCount,
}: {
    text?: string
    widthPx: number
    preserveLineBreaks?: boolean
    collapsedLineCount?: number
}): number => {
    const normalizedText = text?.trim()
    if (!normalizedText) {
        return 0
    }
    const measurement = lazySearchResultCards
        .getLoaded()
        ?.measureResultCardPretextTextBody({
            textBody: {
                text: normalizedText,
                fontFamily: 'sans',
                preserveLineBreaks,
            },
            cardWidthPx: widthPx,
            collapsedLineCount,
        })
    if (measurement == null) {
        const charactersPerLine = Math.max(120, widthPx - 32) / 8
        const paragraphs = preserveLineBreaks
            ? normalizedText.split(/\r?\n/)
            : [normalizedText]
        const lines = paragraphs.reduce(
            (count, line) =>
                count + Math.max(1, Math.ceil(line.length / charactersPerLine)),
            0,
        )
        return Math.min(lines, collapsedLineCount ?? lines) * 27.2
    }
    return measurement.collapsedHeightPx != null &&
        measurement.isOverflowingCollapsedLines
        ? measurement.collapsedHeightPx
        : measurement.heightPx
}
