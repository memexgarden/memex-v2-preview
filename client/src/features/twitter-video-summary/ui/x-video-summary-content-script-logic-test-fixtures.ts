import { EventEmitter } from "@app/common/features/core/events/event-emitter";
import type { ExtUIEvent } from "@/features/core/live/ui/types";
import { Effect } from "effect";
import type { XVideoSummaryContentScriptLogic } from "./x-video-summary-content-script-logic";

export const icon = `<svg viewBox="0 0 9 9"><circle/><path/></svg>`;
export const player = (label = "Play") =>
  `<div class="player"><video></video><div><button id="play" data-testid="x" aria-label="${label}">${icon}</button></div></div>`;
export const status = (id: number, name = "writer") =>
  `<a href="/${name}/status/${id}"><time>1h</time></a>`;
export const show = (html: string) => {
  const element = document.createElement("div");
  element.innerHTML = html;
  document.body.append(element);
  return element;
};
export const post = (id: number) =>
  show(`<article>${status(id)}<p> A  video post </p>${player()}</article>`);
export const buttons = (root: ParentNode = document) =>
  Array.from(
    root.querySelectorAll<HTMLButtonElement>(".memex-x-video-summary-button"),
  );
export const click = (button: Element, shiftKey = false) => {
  const event = new MouseEvent("click", {
    bubbles: true,
    cancelable: true,
    shiftKey,
  });
  button.dispatchEvent(event);
  return event;
};
export const setTime = (video: HTMLVideoElement, value: number) =>
  Object.defineProperty(video, "currentTime", { value, configurable: true });

export const LOGO = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4 4"><path fill="#123" fill-opacity="0.5" stroke="red"/></svg>`;
export const listening = new AbortController().signal;
export const settle = async () => {
  for (let turn = 0; turn < 6; turn += 1) {
    await new Promise((resolve) => setImmediate(resolve));
  }
};
export const page = { id: "row-1", type: "twitter", external_id: "11" };

export function createTestDeps({
  loadLogo = () => Promise.resolve(LOGO),
  storedPage,
  findPage = () => Promise.resolve({ page: storedPage }),
  trackStart = () => Promise.resolve(),
  target = document,
  supportsCss = () => true,
  isExtensionLost = false,
}: {
  loadLogo?: (signal?: AbortSignal) => Promise<string>;
  storedPage?: object;
  findPage?: () => Promise<unknown>;
  trackStart?: () => Promise<void>;
  target?: Document;
  supportsCss?: () => boolean;
  /** The extension was updated or removed while the tab stayed open. */
  isExtensionLost?: boolean;
} = {}) {
  const emitted: Record<string, unknown>[] = [];
  const reported: unknown[] = [];
  const tracked: unknown[] = [];
  const logoLoads: string[] = [];
  const events = new EventEmitter<ExtUIEvent>();
  events.listen((event) => {
    emitted.push(event as unknown as Record<string, unknown>);
  });
  const deps = {
    document: target,
    supportsCss,
    webExtAPIs: {
      runtime: { getURL: (path: string) => `extension:/${path}` },
    },
    bgModules: {
      pageInteractions: { getContentInfoByExternalId: findPage },
      onboarding: {
        trackSummarizeStart: (input: unknown) => {
          tracked.push(input);
          return trackStart();
        },
      },
      errorHandling: {
        events: { emitDetached: (event: unknown) => reported.push(event) },
      },
    },
    services: {
      webExtension: { isRuntimeContextInvalidated: () => isExtensionLost },
    },
    assetService: {
      fetchSvg: (url: string) =>
        Effect.tryPromise({
          try: (signal) => {
            logoLoads.push(url);
            return loadLogo(signal);
          },
          catch: (error) => error as Error,
        }),
    },
  } as unknown as ConstructorParameters<
    typeof XVideoSummaryContentScriptLogic
  >[0];
  return { deps, events, emitted, reported, tracked, logoLoads };
}
