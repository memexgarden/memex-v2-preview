import { expect, it, onTestFinished, vi } from "vitest";
import { DynamicLatexRendererLogic } from "./dynamic-latex-renderer-logic";

/** A renderer whose KaTeX load ends when the test says so. */
function openRenderer() {
  const loads: PromiseWithResolvers<void>[] = [];
  let ready = false;
  const logic = new DynamicLatexRendererLogic({
    service: {
      isReady: () => ready,
      preload: () => {
        const load = Promise.withResolvers<void>();
        loads.push(load);
        return load.promise.then(() => {
          ready = true;
        });
      },
      renderLatexToString: () => (ready ? "<i>x</i>" : null),
    },
  });
  onTestFinished(() => logic.cleanup());
  const subscriber = vi.fn();
  logic.subscribeToLatexRenderer(subscriber);
  return { logic, loads, subscriber };
}

it("loads KaTeX once for two formulas and tells them when it is ready", async () => {
  const { logic, loads, subscriber } = openRenderer();

  const both = Promise.all([
    logic.preloadLatexRenderer(),
    logic.preloadLatexRenderer(),
  ]);
  expect(loads).toHaveLength(1);
  loads[0].resolve();
  await both;

  expect(subscriber).toHaveBeenCalledOnce();
  expect(logic.renderLatexToString("x", {})).toBe("<i>x</i>");
});

it("fails each waiting formula and loads again for the next one", async () => {
  const { logic, loads, subscriber } = openRenderer();
  const failed = Promise.allSettled([
    logic.preloadLatexRenderer(),
    logic.preloadLatexRenderer(),
  ]);
  loads[0].reject(new Error("KaTeX did not load"));
  const reason = new Error("KaTeX did not load");
  expect(await failed).toEqual([
    { status: "rejected", reason },
    { status: "rejected", reason },
  ]);

  const retry = logic.preloadLatexRenderer();
  loads[1].resolve();
  await retry;
  expect(subscriber).toHaveBeenCalledOnce();
});
