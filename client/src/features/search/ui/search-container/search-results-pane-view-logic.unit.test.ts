// @vitest-environment happy-dom
import { expect, it, onTestFinished } from "vitest";
import { SearchResultsPaneViewLogic } from "./search-results-pane-view-logic";

type PaneInputs = ConstructorParameters<
  typeof SearchResultsPaneViewLogic
>[0]["initialInputs"];
type ResultCards = Awaited<
  ReturnType<PaneInputs["loadSearchResultCardsModule"]>
>;

/** A pane without its result cards. The test answers each load of the cards. */
function setupPane() {
  const loads: PromiseWithResolvers<ResultCards>[] = [];
  const reported: (string | undefined)[] = [];
  const logic = new SearchResultsPaneViewLogic({
    bgModules: {
      errorHandling: {
        events: {
          emitDetached: (event: { options?: { context?: string } }) =>
            reported.push(event.options?.context),
        },
      },
    } as never,
    initialInputs: {
      loadSearchResultCardsModule: () => {
        const load = Promise.withResolvers<ResultCards>();
        loads.push(load);
        return load.promise;
      },
      initialSearchResultCardsModule: null,
      navigableVisibleResultIds: [],
      onVisibleResultIdsChange: () => {},
      onFocusResultIndex: () => {},
      hasStaticDocumentResults: false,
      isResultSetLoading: false,
    },
  });
  onTestFinished(() => logic.cleanup());
  return { logic, loads, reported };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

it("reports and shows a failed load of the result cards", async () => {
  const { logic, loads, reported } = setupPane();
  await logic.initialize();
  loads[0].reject(new Error("Chunk missing"));
  await settle();

  expect(reported).toEqual(["search-results:load-result-cards"]);
  expect(logic.state).toMatchObject({
    loadResultCardsState: "error",
    loadResultCardsError: "Chunk missing",
  });
});

it("ignores a failed load of the closed pane after the pane opens again", async () => {
  const { logic, loads, reported } = setupPane();
  await logic.initialize();
  await logic.cleanup();
  await logic.initialize();
  loads[0].reject(new Error("Chunk missing"));
  await settle();
  expect(reported).toEqual([]);

  const cards = {} as ResultCards;
  loads[1].resolve(cards);
  await settle();
  expect(logic.state).toMatchObject({
    searchResultCardsModule: cards,
    loadResultCardsState: "success",
  });
});
