// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import * as React from "react";
import { afterEach, expect, it } from "vitest";
import { derived } from "@app/common/features/core/logic/derived";
import { Logic } from "@app/common/features/core/logic/logic";
import { useLogicState } from "@app/common/features/core/logic/use-logic-state";

afterEach(cleanup);

class FilterLogic extends Logic<null, { query: string }> {
  constructor() {
    super({ deps: null, initialState: { query: "" } });
  }

  setQuery(query: string) {
    this.setState({ query });
  }
}

class ItemsLogic extends Logic<null, { items: string[] }> {
  constructor() {
    super({ deps: null, initialState: { items: ["apple", "pear"] } });
  }

  add(item: string) {
    this.setState({ items: [...this.state.items, item] });
  }
}

function setup() {
  const filter = new FilterLogic();
  const items = new ItemsLogic();
  const calls = { count: 0 };
  const matches = derived({
    sources: [filter, items],
    compute: ({ query }, { items: all }) => {
      calls.count++;
      return all.filter((item) => item.includes(query)).length;
    },
  });
  return { filter, items, matches, calls };
}

function Matches({ value }: { value: ReturnType<typeof setup>["matches"] }) {
  const count = useLogicState(value);
  return <output>{count}</output>;
}

it("renders a derived value from two sources and shares one calculation", () => {
  const { filter, items, matches, calls } = setup();
  let renders = 0;
  render(
    <React.Profiler id="matches" onRender={() => renders++}>
      <Matches value={matches} />
      <Matches value={matches} />
    </React.Profiler>,
  );
  expect(screen.getAllByText("2")).toHaveLength(2);
  expect(calls.count).toBe(1);

  act(() => filter.setQuery("p"));
  expect(screen.getAllByText("2")).toHaveLength(2);
  expect(renders).toBe(1);

  act(() => items.add("plum"));
  expect(screen.getAllByText("3")).toHaveLength(2);
  expect(calls.count).toBe(3);
});

it("stops the calculation after unmount, and shows the current value after a new mount", () => {
  const { filter, items, matches, calls } = setup();
  const view = render(<Matches value={matches} />);
  view.unmount();
  act(() => items.add("plum"));
  act(() => filter.setQuery("pe"));
  expect(calls.count).toBe(1);

  render(<Matches value={matches} />);
  expect(screen.getByText("1")).toBeTruthy();
  expect(calls.count).toBe(2);
});
