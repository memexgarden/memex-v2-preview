// @vitest-environment jsdom
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { Logic } from "@app/common/features/core/logic/logic";
import { useLogicState } from "@app/common/features/core/logic/use-logic-state";
import type { SearchLogicState } from "./search-logic-types";
import { SearchResultsPaneInputsLogic } from "./search-results-pane-inputs-logic";

afterEach(cleanup);

type State = Pick<SearchLogicState, "filteredResults" | "loadState" | "query">;

class ResultsLogic extends Logic<null, State> {
  constructor(filteredResults: State["filteredResults"]) {
    super({
      deps: null,
      initialState: { filteredResults, loadState: "success", query: "" },
    });
  }

  show(filteredResults: State["filteredResults"]) {
    this.setState({ filteredResults });
  }
}

const page = (id: string, title: string) =>
  ({ id, type: "web", title }) as State["filteredResults"][number];

it("renders the list again for any change of a result, also of a field that no card read", () => {
  const a = page("a", "First");
  const b = page("b", "Second");
  const search = new ResultsLogic([a, b]);
  const pane = new SearchResultsPaneInputsLogic({
    searchLogic: search as never,
  });
  const shown: unknown[][] = [];
  function List() {
    const { filteredResults } = useLogicState(search);
    shown.push(pane.keepResultsList([...filteredResults]));
    return null;
  }
  render(<List />);
  // The entities themselves: a card that is scrolled away reads no field.
  expect(shown).toEqual([[a, b]]);
  expect(shown[0]?.[1]).toBe(b);

  const renamed = page("b", "Renamed");
  act(() => search.show([a, renamed]));
  expect(shown.length).toBe(2);
  expect(shown[1]?.[0]).toBe(a);
  expect(shown[1]?.[1]).toBe(renamed);

  // An equal copy keeps the list, so the pane does not render its cards.
  act(() => search.show([a, page("b", "Renamed")]));
  expect(shown.at(-1)).toBe(shown[1]);
});
