import { expect, it, onTestFinished, vi } from "vitest";
import { SvgRendererLogic } from "./svg-renderer-logic";
import { SvgRendererService } from "../services/svg-renderer-service";

it("discards a superseded response before reading its body and reports the active failure once", async () => {
  const first = Promise.withResolvers<Response>();
  const last = Promise.withResolvers<Response>();
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockReturnValueOnce(first.promise)
    .mockReturnValueOnce(last.promise);
  vi.stubGlobal("fetch", fetch);
  onTestFinished(() => {
    vi.unstubAllGlobals();
  });
  const onError = vi.fn();
  const initialInputs = {
    svgRendererService: new SvgRendererService(),
    src: "about:blank",
    onError,
  };
  const logic = new SvgRendererLogic({ initialInputs });
  onTestFinished(() => logic.cleanup());
  await logic.initialize();
  logic.receiveInputs({ ...initialInputs, src: "about:blank#replacement" });
  expect(fetch.mock.calls[0][1]?.signal?.aborted).toBe(true);
  const cancel = vi.fn();
  const obsolete = new Response(new ReadableStream({ cancel }));
  first.resolve(obsolete);
  const failure = new DOMException("The operation failed", "NetworkError");
  last.reject(failure);
  await vi.waitFor(() => expect(logic.state.loadSvgState).toBe("error"));
  expect(cancel).toHaveBeenCalledOnce();
  expect(logic.state.svgContent).toBeNull();
  expect(onError).toHaveBeenCalledExactlyOnceWith(failure);
});
