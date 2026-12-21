// @vitest-environment jsdom
import { cleanup, waitFor } from "@testing-library/react";
import { useEffect, useLayoutEffect } from "react";
import { afterEach, describe, expect, it } from "vitest";

import { Logic } from "@app/common/features/core/logic/logic";
import { useLogic } from "./use-logic.js";
import { renderInApp } from "./use-logic-test-app.js";

afterEach(cleanup);

interface Inputs {
  value: number;
}

interface InputsDeps {
  label: string;
  trace: string[];
  initialInputs: Inputs;
}

class InputsLogic extends Logic<InputsDeps, { value: number }> {
  readonly constructorInputs: Inputs;
  readonly changes: Array<{ previous: Inputs; current: Inputs }> = [];

  constructor(deps: InputsDeps) {
    super({ deps, initialState: { value: 0 } });
    this.constructorInputs = deps.initialInputs;
  }

  get latestInputs(): Inputs {
    return this.currentInputs;
  }

  protected override onInputsChange(previous: Inputs): void {
    this.changes.push({ previous, current: this.currentInputs });
  }

  protected override async onInitialize(): Promise<void> {
    this.deps.trace.push(`init:${this.deps.label}`);
  }

  protected override async onCleanup(): Promise<void> {
    this.deps.trace.push(`cleanup:${this.deps.label}`);
  }
}

interface InputsViewProps {
  deps: Omit<InputsDeps, "initialInputs">;
  value: number;
  onLogic: (logic: InputsLogic) => void;
  onLayout: (inputs: Inputs) => void;
}

function InputsView({ deps, value, onLogic, onLayout }: InputsViewProps) {
  const { logic } = useLogic({
    LogicClass: InputsLogic,
    deps,
    inputs: { value },
  });

  // The hook's layout effect runs first, so this shows what the Logic holds
  // before the browser paints.
  useLayoutEffect(() => {
    onLayout(logic.latestInputs);
  });

  useEffect(() => {
    onLogic(logic);
  }, [logic, onLogic]);

  return null;
}

function renderInputs(deps: Omit<InputsDeps, "initialInputs">, value: number) {
  const instances: InputsLogic[] = [];
  const atLayout: Inputs[] = [];
  const onLogic = (logic: InputsLogic) => {
    instances.push(logic);
  };
  const onLayout = (inputs: Inputs) => {
    atLayout.push(inputs);
  };
  const view = (nextDeps: typeof deps, nextValue: number) => (
    <InputsView
      deps={nextDeps}
      value={nextValue}
      onLogic={onLogic}
      onLayout={onLayout}
    />
  );
  const result = renderInApp(view(deps, value));
  return {
    ...result,
    instances,
    atLayout,
    rerender: (nextDeps: typeof deps, nextValue: number) =>
      result.rerender(view(nextDeps, nextValue)),
  };
}

describe("useLogic inputs", () => {
  it("gives the first inputs to the constructor", () => {
    const { instances } = renderInputs({ label: "a", trace: [] }, 1);

    expect(instances[0]?.constructorInputs).toEqual({ value: 1 });
    expect(instances[0]?.latestInputs).toEqual({ value: 1 });
    expect(instances[0]?.changes).toEqual([]);
  });

  it("gives changed inputs to the same instance before paint", () => {
    const deps = { label: "a", trace: [] };
    const { instances, atLayout, rerender } = renderInputs(deps, 1);

    rerender({ label: "a", trace: deps.trace }, 2);

    expect(atLayout).toEqual([{ value: 1 }, { value: 2 }]);
    expect(instances).toHaveLength(1);
    expect(instances[0]?.changes).toEqual([
      { previous: { value: 1 }, current: { value: 2 } },
    ]);
  });

  it("ignores a new inputs object with equal values", () => {
    const deps = { label: "a", trace: [] };
    const { instances, rerender } = renderInputs(deps, 1);

    rerender(deps, 1);

    expect(instances).toHaveLength(1);
    expect(instances[0]?.changes).toEqual([]);
  });

  it("gives no inputs to a Logic after its cleanup starts", async () => {
    const first = { label: "first", trace: [] as string[] };
    const second = { label: "second", trace: [] as string[] };
    const { instances, rerender, unmount } = renderInputs(first, 1);
    await waitFor(() => expect(first.trace).toEqual(["init:first"]));

    rerender(second, 2);
    await waitFor(() => expect(first.trace).toContain("cleanup:first"));
    expect(instances).toHaveLength(2);
    expect(instances[1]?.constructorInputs).toEqual({ value: 2 });

    unmount();
    await waitFor(() => expect(second.trace).toContain("cleanup:second"));
    instances[1]?.receiveInputs({ value: 3 });

    expect(instances[0]?.latestInputs).toEqual({ value: 1 });
    expect(instances[0]?.changes).toEqual([]);
    expect(instances[1]?.latestInputs).toEqual({ value: 2 });
    expect(instances[1]?.changes).toEqual([]);
  });

  it("does not accept inputs together with initialInputs", () => {
    const options = {
      LogicClass: InputsLogic,
      deps: { label: "a", trace: [] },
      inputs: { value: 1 },
      initialInputs: { value: 1 },
    };
    function BothView() {
      // @ts-expect-error `inputs` and `initialInputs` exclude each other.
      useLogic(options);
      return null;
    }

    expect(BothView).toBeTypeOf("function");
  });
});
