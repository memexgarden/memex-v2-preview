// @vitest-environment jsdom
import { act, cleanup, waitFor } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { renderInApp } from "@/features/core/logic/use-logic-test-app";
import { SvgRendererService } from "../services/svg-renderer-service";
import { SvgRenderer } from "./index";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("renders only the current SVG and aborts pending reads on replacement and unmount", async () => {
  const first = Promise.withResolvers<Response>();
  const current = Promise.withResolvers<Response>();
  const last = Promise.withResolvers<Response>();
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockReturnValueOnce(first.promise)
    .mockReturnValueOnce(current.promise)
    .mockReturnValueOnce(last.promise);
  vi.stubGlobal("fetch", fetch);
  const svgRendererService = new SvgRendererService();
  const onError = vi.fn();
  const image = (src: string) =>
    createElement(SvgRenderer, {
      svgRendererService,
      src,
      size: "small",
      alt: document.URL,
      onError,
    });
  const view = renderInApp(image(document.URL));
  await waitFor(() => expect(fetch).toHaveBeenCalledOnce());
  expect(fetch.mock.calls[0][1]?.signal?.aborted).toBe(false);
  view.rerender(image(document.URL + "#current"));
  await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
  expect(fetch.mock.calls[0][1]?.signal?.aborted).toBe(true);
  const svg = document.createElementNS(
    "http://www.w3.org/2000/svg",
    "svg",
  ).outerHTML;
  await act(async () => {
    current.resolve(new Response(svg));
    first.reject(new DOMException("Aborted", "AbortError"));
  });
  const displayed = await view.findByRole("img");
  expect(displayed.getAttribute("src")).toBe(
    `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`,
  );
  view.rerender(image(document.URL + "#pending"));
  await waitFor(() => expect(fetch).toHaveBeenCalledTimes(3));
  expect(view.queryByRole("img")).toBeNull();
  const pending = fetch.mock.calls[2][1]?.signal;
  expect(pending?.aborted).toBe(false);
  view.unmount();
  await waitFor(() => expect(pending?.aborted).toBe(true));
  await act(async () => {
    last.reject(pending?.reason);
  });
  expect(onError).not.toHaveBeenCalled();
});
