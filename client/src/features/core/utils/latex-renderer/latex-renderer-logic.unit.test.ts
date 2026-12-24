import { describe, expect, it, onTestFinished, vi } from "vitest";
import type { LatexRenderRequestMessage } from "./extension-messages";
import { LatexRendererLogic } from "./latex-renderer-logic";

const OPTIONS = { displayMode: false } as never;
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

/** A renderer whose offscreen document answers when the test says so. */
async function createRenderer() {
  const requests: Array<
    PromiseWithResolvers<unknown> & { message: LatexRenderRequestMessage }
  > = [];
  const warn = vi.fn();
  const logic = new LatexRendererLogic({
    logger: { warn, error: vi.fn() },
    offscreenService: {
      isAvailable: () => true,
      renderLatex: (message: LatexRenderRequestMessage) => {
        const request = { ...Promise.withResolvers<unknown>(), message };
        requests.push(request);
        return request.promise;
      },
    },
  } as never);
  onTestFinished(() => logic.cleanup());
  await logic.initialize();
  const answer = (index: number, html: string) =>
    requests[index]?.resolve({
      type: "MEMEX_LATEX_RENDER_RESPONSE",
      requestId: requests[index].message.requestId,
      html,
    });
  return { logic, requests, warn, answer };
}

describe("LatexRendererLogic", () => {
  it("asks once for a formula and then shows its markup", async () => {
    const { logic, requests, answer } = await createRenderer();
    const subscriber = vi.fn();
    logic.subscribeToLatexRenderer(subscriber);

    expect(logic.renderLatexToString("x^2", OPTIONS)).toBeNull();
    expect(logic.renderLatexToString("x^2", OPTIONS)).toBeNull();
    expect(requests).toHaveLength(1);
    answer(0, "<i>x</i>");
    await vi.waitFor(() => expect(subscriber).toHaveBeenCalledOnce());

    expect(logic.renderLatexToString("x^2", OPTIONS)).toBe("<i>x</i>");
  });

  it("logs a failed request and asks again for the formula", async () => {
    const { logic, requests, warn } = await createRenderer();

    logic.renderLatexToString("x^2", OPTIONS);
    requests[0]?.reject(new Error("No offscreen document"));
    await vi.waitFor(() => expect(warn).toHaveBeenCalledOnce());

    logic.renderLatexToString("x^2", OPTIONS);
    expect(requests).toHaveLength(2);
  });

  it("asks again after a restart and ignores the request of the earlier run", async () => {
    const { logic, requests, warn, answer } = await createRenderer();
    const subscriber = vi.fn();
    logic.subscribeToLatexRenderer(subscriber);
    logic.renderLatexToString("x^2", OPTIONS);

    void logic.cleanup();
    await logic.initialize();
    logic.renderLatexToString("x^2", OPTIONS);
    expect(requests).toHaveLength(2);
    requests[0]?.reject(new Error("Old document closed"));
    await settle();
    expect(warn).not.toHaveBeenCalled();

    answer(1, "<i>x</i>");
    await vi.waitFor(() => expect(subscriber).toHaveBeenCalledOnce());
    expect(logic.renderLatexToString("x^2", OPTIONS)).toBe("<i>x</i>");
  });
});
