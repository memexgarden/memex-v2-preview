// @vitest-environment jsdom
import { cleanup } from "@testing-library/react";
import { useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { Logic } from "@app/common/features/core/logic/logic";
import { useLogic } from "./use-logic.js";
import { renderInApp } from "./use-logic-test-app.js";

// Only `Date` is fake, so that `Date.now()` stays fixed between renders and
// the timers of React and Testing Library still run.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

interface CallbackDeps {
  onSave: unknown;
}

class CallbackLogic extends Logic<CallbackDeps, { value: number }> {
  constructor(deps: CallbackDeps) {
    super({ deps, initialState: { value: 0 } });
  }
}

interface CallbackViewProps {
  onSave: unknown;
  onLogic: (logic: CallbackLogic) => void;
}

function CallbackView({ onSave, onLogic }: CallbackViewProps) {
  const { logic } = useLogic({ LogicClass: CallbackLogic, deps: { onSave } });

  useEffect(() => {
    onLogic(logic);
  }, [logic, onLogic]);

  return null;
}

function renderEach(values: unknown[], gapMs = 0) {
  const instances: CallbackLogic[] = [];
  const onLogic = (logic: CallbackLogic) => {
    instances.push(logic);
  };
  const [first, ...rest] = values;
  const { rerender, app } = renderInApp(
    <CallbackView onSave={first} onLogic={onLogic} />,
  );
  for (const value of rest) {
    vi.setSystemTime(Date.now() + gapMs);
    rerender(<CallbackView onSave={value} onLogic={onLogic} />);
  }
  const warnings = app.services.logger.entries.filter(
    (entry) => entry.level === "warn",
  );
  return { instances, warnings };
}

const newFunctions = (count: number) =>
  Array.from({ length: count }, () => () => {});

describe("useLogic rebuild warning", () => {
  it("warns once when a deps value is new on each render", () => {
    const { instances, warnings } = renderEach(newFunctions(13));

    expect(instances).toHaveLength(13);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]?.fields).toEqual({
      logic: "CallbackLogic",
      changedDeps: "deps.onSave",
      rebuilds: 10,
    });
  });

  it("names the changed value in objects that refer to themselves", () => {
    const values = Array.from({ length: 13 }, (_, count) => {
      const value: Record<string, unknown> = {};
      value.self = value;
      value.count = count;
      return value;
    });
    const { instances, warnings } = renderEach(values);

    expect(instances).toHaveLength(13);
    expect(warnings[0]?.fields).toEqual({
      logic: "CallbackLogic",
      changedDeps: "deps.onSave.count",
      rebuilds: 10,
    });
  });

  it("does not warn for one change of a deps value", () => {
    const { instances, warnings } = renderEach([1, 2]);

    expect(instances).toHaveLength(2);
    expect(warnings).toEqual([]);
  });

  it("does not warn when the rebuilds are more than a second apart", () => {
    const { instances, warnings } = renderEach(newFunctions(13), 1001);

    expect(instances).toHaveLength(13);
    expect(warnings).toEqual([]);
  });

  it("does not warn outside development", async () => {
    // The hook reads the flag when its module loads, so the test loads new
    // copies of the hook and of the app provider after it changes the flag.
    vi.stubEnv("DEV", false);
    vi.resetModules();
    const hook = await import("./use-logic.js");
    const testApp = await import("./use-logic-test-app.js");

    function ProductionView({ onSave }: { onSave: unknown }) {
      hook.useLogic({ LogicClass: CallbackLogic, deps: { onSave } });
      return null;
    }

    const [first, ...rest] = newFunctions(13);
    const { rerender, app } = testApp.renderInApp(
      <ProductionView onSave={first} />,
    );
    for (const value of rest) {
      rerender(<ProductionView onSave={value} />);
    }

    expect(
      app.services.logger.entries.filter((entry) => entry.level === "warn"),
    ).toEqual([]);
  });
});
