import { getEventListeners } from "node:events";
import { Effect } from "effect";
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

it("waits for the owner to run the read and skips a cancelled request", async () => {
  const fetch = vi.fn<typeof globalThis.fetch>();
  vi.stubGlobal("fetch", fetch);
  onTestFinished(() => {
    vi.unstubAllGlobals();
  });
  const owner = new AbortController();
  const read = new SvgRendererService().fetchSvg("about:blank", owner.signal);
  expect(fetch).not.toHaveBeenCalled();
  owner.abort();
  await expect(Effect.runPromise(read)).rejects.toBe(owner.signal.reason);
  expect(fetch).not.toHaveBeenCalled();
});

it("detaches the transport from the owner after a successful read", async () => {
  const owner = new AbortController();
  const response = Promise.withResolvers<Response>();
  vi.stubGlobal("fetch", () => response.promise);
  onTestFinished(() => {
    vi.unstubAllGlobals();
  });
  const svg = new Blob([], { type: "image/svg+xml" });
  const read = new SvgRendererService().fetchSvg("about:blank", owner.signal);
  const result = Effect.runPromise(read);
  expect(getEventListeners(owner.signal, "abort")).toHaveLength(1);
  response.resolve(new Response(svg));
  await expect(result).resolves.toBe(await svg.text());
  expect(getEventListeners(owner.signal, "abort")).toHaveLength(0);
});
