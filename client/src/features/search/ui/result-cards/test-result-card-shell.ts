import { onTestFinished, vi } from "vitest";
import { mapSharedContentIdDeterministicSync } from "@app/common/features/core/utils/content/content-id-policy";
import { toastManager } from "@/features/core/ui/coss/toast";
import youtubeVideoFixture from "@/features/testing/fixtures/content-types/youtube-video.json";
import {
  lazyContentEntityOverlays,
  lazyMobileShareFlow,
  lazyResultCardActionMenu,
  lazyResultCardMobileActionSheet,
  lazyResultCardTemplateEditor,
  lazyTagPicker,
} from "@/features/core/live/ui/lazy-ui-modules";
import type { SearchResultEntity } from "../search-container/logic";
import type { ResultCardLogicDependencies } from "./logic-state";
import { ResultCardShellLogic } from "./result-card-shell-logic";
import type { CardMouseEvent, CardPointerEvent } from "./shell-event-types";

export const video = {
  id: mapSharedContentIdDeterministicSync({
    type: "youtube",
    externalId: youtubeVideoFixture.videoId,
  }),
  type: "youtube",
  external_id: youtubeVideoFixture.videoId,
  url: youtubeVideoFixture.url,
  title: youtubeVideoFixture.videoInfo.title,
  description: youtubeVideoFixture.videoInfo.description,
  created_at: 0,
  updated_at: 0,
} as unknown as SearchResultEntity;

export const annotation = {
  id: "c1f0b0de-8a55-4c0b-9e3e-5b8a4a5c7d02",
  type: "annotation",
  content: { type: "doc", content: [] },
  created_at: 0,
  updated_at: 0,
} as unknown as SearchResultEntity;

/** The overlay modules load real UI bundles; the Logic only asks whether they have loaded. */
const stubOverlayModules = () =>
  Object.fromEntries(
    Object.entries({
      tagPicker: lazyTagPicker,
      touchTagPicker: lazyContentEntityOverlays,
      actionMenu: lazyResultCardActionMenu,
      templateEditor: lazyResultCardTemplateEditor,
      actionSheet: lazyResultCardMobileActionSheet,
      shareFlow: lazyMobileShareFlow,
    }).map(([name, module]) => [
      name,
      vi.spyOn(module, "load").mockResolvedValue({} as never),
    ]),
  );

/** A mounted result card: the real Logic, connected to real DOM elements as the card frame connects it. */
export async function mountResultCard(
  inputs: Partial<ResultCardLogicDependencies> = {},
) {
  const modules = stubOverlayModules();
  const toasts = vi.spyOn(toastManager, "add").mockReturnValue("toast");
  const reportedErrors: { error: unknown; context: string }[] = [];
  const nativeMessages: Record<string, unknown>[] = [];
  const errorHandling = {
    events: {
      emitDetached: (event: {
        error: unknown;
        options: { context: string };
      }) => {
        reportedErrors.push({
          error: event.error,
          context: event.options.context,
        });
      },
    },
  } as unknown as ResultCardLogicDependencies["errorHandling"];
  const allInputs: ResultCardLogicDependencies = {
    entity: video,
    errorHandling,
    ...inputs,
  };
  const logic = new ResultCardShellLogic({ initialInputs: allInputs });

  document.body.innerHTML = `
    <main>
      <div id="card" data-result-card-can-drag="true">
        <a id="link" data-result-card-link="true" href="https://example.com/">link</a>
        <button id="select" class="result-card-select-button">select</button>
        <button id="button">button</button>
        <span id="plain">plain</span>
        <span id="tag" data-result-card-tag-pill="true">tag</span>
        <span id="mobile" data-result-card-mobile-action-target="true">m</span>
        <div id="content"><p id="text" data-testid="text-section">text</p></div>
      </div>
    </main>`;
  const find = (id: string) => {
    const element = document.getElementById(id);
    if (element == null) throw new Error(`No element ${id}`);
    return element as HTMLDivElement;
  };
  const card = find("card");
  const frameRef = logic.getCardFrameRef();
  frameRef(card);
  logic.setContentElement(find("content"));
  logic.setTextContentElement(find("text"));
  logic.setTextBodyElement(find("text"));
  await logic.initialize();
  onTestFinished(async () => {
    await logic.cleanup();
    frameRef(null);
    document.body.innerHTML = "";
    vi.restoreAllMocks();
    vi.useRealTimers();
  });
  return {
    logic,
    card,
    find,
    modules,
    toasts,
    reportedErrors,
    nativeMessages,
    inputs: allInputs,
    /** Installs the message bridge of the native app. */
    connectNativeApp: () => {
      vi.stubGlobal("ReactNativeWebView", {
        postMessage: (message: string) => {
          nativeMessages.push(JSON.parse(message));
        },
      });
      onTestFinished(() => {
        vi.unstubAllGlobals();
      });
    },
  };
}

type FireResult = { isPrevented: boolean; isStopped: boolean };

/**
 * Dispatches a real DOM event and gives the handler of the card the event as
 * React does: `currentTarget` is the element with the handler and
 * `nativeEvent` is the DOM event.
 */
export function fire(
  target: Element,
  type: string,
  handler: (event: never) => unknown,
  options: {
    on?: Element;
    init?: MouseEventInit & { pointerType?: string };
  } = {},
): FireResult {
  const owner = options.on ?? document.getElementById("card")!;
  let isStopped = true;
  const onReach = () => {
    isStopped = false;
  };
  const onEvent = (native: Event) => {
    const event = new Proxy(native, {
      get: (source, key) => {
        if (key === "nativeEvent") return native;
        const value = Reflect.get(source, key, source) as unknown;
        return typeof value === "function" ? value.bind(source) : value;
      },
    }) as unknown as CardMouseEvent & CardPointerEvent;
    handler(event as never);
  };
  const init = { bubbles: true, cancelable: true, ...options.init };
  const native = type.startsWith("pointer")
    ? new PointerEvent(type, init)
    : new MouseEvent(type, init);
  owner.addEventListener(type, onEvent);
  document.addEventListener(type, onReach);
  target.dispatchEvent(native);
  owner.removeEventListener(type, onEvent);
  document.removeEventListener(type, onReach);
  return { isPrevented: native.defaultPrevented, isStopped };
}

/** The test DOM has no layout, so a test gives the sizes that the browser would measure. */
export const setHeights = (
  element: HTMLElement,
  heights: { content?: number; visible?: number; rendered?: number },
) => {
  const define = (name: string, value: number) =>
    Object.defineProperty(element, name, { configurable: true, value });
  define("scrollHeight", heights.content ?? 0);
  define("clientHeight", heights.visible ?? heights.content ?? 0);
  element.getBoundingClientRect = () =>
    ({
      top: 0,
      height: heights.rendered ?? heights.content ?? 0,
    }) as DOMRect;
};
