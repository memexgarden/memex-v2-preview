import { Logic } from "@app/common/features/core/logic/logic";
import { getUntracked, trackMemo } from "proxy-compare";
import type { SearchLogic } from "./logic";

type ResultsListItem = object & { id?: string; renderKey?: string };

const getItemKey = (item: ResultsListItem): string | undefined =>
  item.renderKey ?? item.id;

/**
 * The entity behind a tracked state proxy. The component then renders again
 * for any change of the entity, not only for the fields it read, because the
 * results pane keeps what it worked out from the entity and reads it once.
 */
const followWholeItem = <Item extends object>(item: Item): Item => {
  const entity = getUntracked(item);
  if (entity == null) {
    return item;
  }
  trackMemo(item);
  return entity;
};

const isShallowEqual = (left: object, right: object): boolean => {
  if (left === right) {
    return true;
  }
  const leftEntries = Object.entries(left);
  if (leftEntries.length !== Object.keys(right).length) {
    return false;
  }
  return leftEntries.every(([key, value]) =>
    Object.is(value, (right as Record<string, unknown>)[key]),
  );
};

/**
 * Keeps the inputs of the results pane the same while the results it shows
 * stay the same, so a render of the search component does not render the
 * result cards again.
 *
 * `resultsQuery` is the query of the shown results. It follows the query of
 * the search while a search loads or failed, and when the search replaces
 * its results, and keeps the query the shown results were loaded for until
 * then. A new query then re-renders no card before the search replaces the
 * results.
 */
export class SearchResultsPaneInputsLogic extends Logic<
  { searchLogic: Pick<SearchLogic, "state" | "subscribe"> },
  { resultsQuery: string }
> {
  private keptResults: ResultsListItem[] | null = null;
  private shownResults: SearchLogic["state"]["filteredResults"];

  constructor(deps: { searchLogic: Pick<SearchLogic, "state" | "subscribe"> }) {
    super({
      deps,
      initialState: { resultsQuery: deps.searchLogic.state.query },
    });
    this.shownResults = deps.searchLogic.state.filteredResults;
  }

  protected async onInitialize(): Promise<void> {
    this.registerCleanup(
      this.deps.searchLogic.subscribe(() => this.syncResultsQuery()),
    );
    this.syncResultsQuery();
  }

  private syncResultsQuery(): void {
    const { loadState, query, filteredResults } = this.deps.searchLogic.state;
    const hasNewResults = filteredResults !== this.shownResults;
    this.shownResults = filteredResults;
    if (loadState === "success" && !hasNewResults) {
      return;
    }
    this.setState({ resultsQuery: query });
  }

  /**
   * Returns the list of the previous call while it has the same items.
   * An item equal in each field to the previous item with its key is
   * replaced by that item, as the search rebuilds placeholder results
   * (pending imports, failed URLs, selected entities) on each call.
   */
  keepResultsList = <Item extends ResultsListItem>(results: Item[]): Item[] => {
    const previous = (this.keptResults ?? []) as Item[];
    const previousByKey = new Map<string | undefined, Item>(
      previous.map((item) => [getItemKey(item), item]),
    );
    const kept = results.map(followWholeItem).map((item) => {
      const previousItem = previousByKey.get(getItemKey(item));
      return previousItem != null && isShallowEqual(previousItem, item)
        ? previousItem
        : item;
    });
    if (
      this.keptResults != null &&
      kept.length === previous.length &&
      kept.every((item, index) => item === previous[index])
    ) {
      return previous;
    }
    this.keptResults = kept;
    return kept;
  };
}
