// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import * as React from "react";
import { afterEach, expect, it } from "vitest";
import {
  Logic,
  type LogicSelection,
} from "@app/common/features/core/logic/logic";
import { useLogicState } from "@app/common/features/core/logic/use-logic-state";

afterEach(cleanup);

interface Counts {
  left: number;
  right: number;
  side: "left" | "right";
}

class CountsLogic extends Logic<null, Counts> {
  constructor() {
    super({ deps: null, initialState: { left: 0, right: 0, side: "left" } });
  }

  update(patch: Partial<Counts>) {
    this.setState(patch);
  }

  calculations = 0;
  readonly positive = this.select((state) => state.left > 0);
  readonly current = this.select(
    (state) => {
      this.calculations++;
      return state[state.side];
    },
    { track: true },
  );
  readonly total = this.select(
    [(state) => state.left, (state) => state.right],
    (left, right) => {
      this.calculations++;
      return left + right;
    },
  );
  readonly count = this.select(
    (state, side: Counts["side"]) => state[side],
    (value) => {
      this.calculations++;
      return value;
    },
    { keyed: true },
  );
  readonly summary = this.select((state) => ({ positive: state.left > 0 }), {
    equals: (a, b) => a.positive === b.positive,
  });
}

function Count({ selection }: { selection: LogicSelection<number> }) {
  const count = useLogicState(selection);
  return <output>{count}</output>;
}

function Summary({ logic }: { logic: CountsLogic }) {
  const positive = useLogicState(logic.positive);
  const summary = useLogicState(logic.summary);
  return <output>{positive && summary.positive ? "positive" : "empty"}</output>;
}

it("keeps the previous render when both the primitive and the object compare equal", () => {
  const logic = new CountsLogic();
  let renders = 0;
  render(
    <React.Profiler id="summary" onRender={() => renders++}>
      <Summary logic={logic} />
    </React.Profiler>,
  );
  expect(screen.getByText("empty")).toBeTruthy();
  act(() => logic.update({ left: 1 }));
  expect(screen.getByText("positive")).toBeTruthy();
  act(() => logic.update({ left: 2 }));
  expect(renders).toBe(2);
});

it("tracks the new branch even when both branches have the same value", () => {
  const logic = new CountsLogic();
  render(<Count selection={logic.current} />);
  act(() => logic.update({ side: "right" }));
  act(() => logic.update({ left: 1 }));
  expect(logic.calculations).toBe(2);
  expect(screen.getByText("0")).toBeTruthy();
  act(() => logic.update({ right: 2 }));
  expect(screen.getByText("2")).toBeTruthy();
});

it("shares the projection until the last reader leaves and skips writes outside its inputs", () => {
  const logic = new CountsLogic();
  const view = render(
    <>
      <Count selection={logic.total} />
      <Count selection={logic.total} />
    </>,
  );
  act(() => logic.update({ side: "right" }));
  expect(logic.calculations).toBe(1);
  act(() => logic.update({ right: 2 }));
  expect(screen.getAllByText("2")).toHaveLength(2);
  expect(logic.calculations).toBe(2);
  view.rerender(<Count selection={logic.total} />);
  act(() => logic.update({ left: 1 }));
  expect(screen.getByText("3")).toBeTruthy();
  view.unmount();
  act(() => logic.update({ left: 4 }));
  expect(logic.calculations).toBe(3);
  render(<Count selection={logic.total} />);
  expect(screen.getByText("6")).toBeTruthy();
});

it("shares one key across readers and follows a different key or owner after a render", () => {
  const logic = new CountsLogic();
  const other = new CountsLogic();
  const view = render(
    <>
      <Count selection={logic.count("left")} />
      <Count selection={logic.count("left")} />
    </>,
  );
  expect(logic.calculations).toBe(1);
  view.rerender(
    <>
      <Count selection={logic.count("right")} />
      <Count selection={other.count("left")} />
    </>,
  );
  act(() => logic.update({ left: 4, right: 5 }));
  act(() => other.update({ left: 7 }));
  expect(screen.getByText("5")).toBeTruthy();
  expect(screen.getByText("7")).toBeTruthy();
  expect(logic.calculations).toBe(3);
});

function Writer({ logic }: { logic: CountsLogic }) {
  // Effect: simulate an external write before React subscribes the reader.
  React.useLayoutEffect(() => {
    logic.update({ left: 3 });
  }, [logic]);
  return null;
}

it("observes a write between render and subscription", () => {
  const logic = new CountsLogic();
  render(
    <>
      <Count selection={logic.current} />
      <Writer logic={logic} />
    </>,
  );
  expect(screen.getByText("3")).toBeTruthy();
});

class ItemLogic extends Logic<
  null,
  { item: { name: string; version: number } }
> {
  constructor() {
    super({
      deps: null,
      initialState: { item: { name: "draft", version: 1 } },
    });
  }

  readonly items = this.select(
    (state) => Object.freeze({ rows: [state.item] }),
    { track: true },
  );

  revise() {
    this.setState({ item: { ...this.state.item, version: 2 } });
  }
}

function Item({ logic, details }: { logic: ItemLogic; details: boolean }) {
  const { rows } = useLogicState(logic.items);
  return (
    <output>
      {rows[0]?.name}
      {details && rows[0]?.version}
    </output>
  );
}

it("keeps the whole item current when a reader displays only its name", () => {
  const logic = new ItemLogic();
  const view = render(<Item logic={logic} details={false} />);
  act(() => logic.revise());
  view.rerender(<Item logic={logic} details />);
  expect(screen.getByText("draft2")).toBeTruthy();
});
