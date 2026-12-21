// @vitest-environment jsdom
import { cleanup, waitFor } from "@testing-library/react";
import { useEffect } from "react";
import { afterEach, describe, expect, it } from "vitest";

import { Logic } from "@app/common/features/core/logic/logic";
import { useLogic } from "./use-logic.js";
import { renderInApp } from "./use-logic-test-app.js";

afterEach(cleanup);

interface ProbeDeps {
  trace: string[];
  extra?: unknown;
}

class ProbeLogic extends Logic<ProbeDeps, { value: number }> {
  constructor(deps: ProbeDeps) {
    super({ deps, initialState: { value: 0 } });
  }

  protected override async onInitialize(): Promise<void> {
    this.deps.trace.push("init");
  }

  protected override async onCleanup(): Promise<void> {
    this.deps.trace.push("cleanup");
  }
}

class Service {
  constructor(readonly name: string) {}
}

interface ProbeViewProps {
  deps: ProbeDeps;
  onRender: () => void;
  onLogic: (logic: ProbeLogic) => void;
}

function ProbeView({ deps, onRender, onLogic }: ProbeViewProps) {
  onRender();
  const { logic } = useLogic({ LogicClass: ProbeLogic, deps });

  useEffect(() => {
    onLogic(logic);
  }, [logic, onLogic]);

  return null;
}

async function renderTwice(first: unknown, next: unknown) {
  const trace: string[] = [];
  const instances: ProbeLogic[] = [];
  let renders = 0;
  const onRender = () => {
    renders += 1;
  };
  const onLogic = (logic: ProbeLogic) => {
    instances.push(logic);
  };
  const { rerender } = renderInApp(
    <ProbeView
      deps={{ trace, extra: first }}
      onRender={onRender}
      onLogic={onLogic}
    />,
  );
  await waitFor(() => expect(trace).toEqual(["init"]));
  const rendersBefore = renders;

  rerender(
    <ProbeView
      deps={{ trace, extra: next }}
      onRender={onRender}
      onLogic={onLogic}
    />,
  );
  return { trace, instances, rerenders: renders - rendersBefore };
}

const service = new Service("notes");

// A new plain object on each call, which refers to itself before its other
// entry, so that a comparison that follows `self` first never reaches `count`.
const selfReferring = (count: number) => {
  const value: Record<string, unknown> = {};
  value.self = value;
  value.count = count;
  return value;
};
const ignoreRender = () => {};

describe("useLogic deps comparison", () => {
  it.each([
    { name: "a new object with equal values", first: 1, next: 1 },
    {
      name: "equal nested plain objects",
      first: { api: { notes: service } },
      next: { api: { notes: service } },
    },
    { name: "arrays with equal elements", first: [1, [2]], next: [1, [2]] },
    {
      name: "the same class instance",
      first: { notes: service },
      next: { notes: service },
    },
    {
      name: "equal objects that refer to themselves",
      first: selfReferring(1),
      next: selfReferring(1),
    },
  ])("keeps the instance and renders once for $name", async (values) => {
    const { trace, instances, rerenders } = await renderTwice(
      values.first,
      values.next,
    );

    expect(rerenders).toBe(1);
    expect(instances).toHaveLength(1);
    expect(trace).toEqual(["init"]);
  });

  it.each([
    { name: "a changed top-level value", first: 1, next: 2 },
    {
      name: "a changed nested value",
      first: { api: { notes: 1 } },
      next: { api: { notes: 2 } },
    },
    { name: "a changed array element", first: [1, 2], next: [1, 3] },
    { name: "a longer array", first: [1, 2], next: [1, 2, 3] },
    {
      name: "a new class instance with equal fields",
      first: new Service("notes"),
      next: new Service("notes"),
    },
    {
      name: "a changed value in objects that refer to themselves",
      first: selfReferring(1),
      next: selfReferring(2),
    },
  ])(
    "creates a new instance and cleans up the old one for $name",
    async (values) => {
      const { trace, instances } = await renderTwice(values.first, values.next);

      await waitFor(() =>
        expect(trace.toSorted()).toEqual(["cleanup", "init", "init"]),
      );
      expect(instances).toHaveLength(2);
      expect(instances[1]).not.toBe(instances[0]);
    },
  );

  it("keeps the instance when the deps object only reorders its keys", async () => {
    const trace: string[] = [];
    const instances: ProbeLogic[] = [];
    const onLogic = (logic: ProbeLogic) => {
      instances.push(logic);
    };
    const { rerender } = renderInApp(
      <ProbeView
        deps={{ trace, extra: 1 }}
        onRender={ignoreRender}
        onLogic={onLogic}
      />,
    );
    await waitFor(() => expect(trace).toEqual(["init"]));

    rerender(
      <ProbeView
        deps={{ extra: 1, trace }}
        onRender={ignoreRender}
        onLogic={onLogic}
      />,
    );
    expect(instances).toHaveLength(1);
    expect(trace).toEqual(["init"]);
  });
});
