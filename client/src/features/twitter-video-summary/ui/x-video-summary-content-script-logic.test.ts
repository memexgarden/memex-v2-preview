// @vitest-environment jsdom
// @vitest-environment-options {"url": "https://x.com/home"}
import { EventEmitter } from "@app/common/features/core/events/event-emitter";
import { setupLogicTest } from "@/features/core/tests/full-application";
import type { ExtUIEvent } from "@/features/core/live/ui/types";
import { Effect } from "effect";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { XVideoSummaryContentScriptLogic } from "./x-video-summary-content-script-logic";

import {
  icon,
  player,
  status,
  show,
  post,
  buttons,
  click,
  listening,
  LOGO,
  page,
  settle,
  setTime,
} from "./x-video-summary-content-script-logic-test-fixtures";

const NOW = 1_700_000_000_000;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
});
afterEach(() => {
  document.body.innerHTML = "";
  vi.useRealTimers();
});

async function start({
  attachOnStart = true,
  loadLogo = () => Promise.resolve(LOGO),
  storedPage,
  userId = "reader",
  color,
  findPage = () => Promise.resolve({ page: storedPage }),
  trackStart = () => Promise.resolve(),
  target = document,
  supportsCss = () => true,
}: {
  attachOnStart?: boolean;
  loadLogo?: (signal?: AbortSignal) => Promise<string>;
  storedPage?: object;
  userId?: string | null;
  color?: number;
  findPage?: () => Promise<unknown>;
  trackStart?: () => Promise<void>;
  target?: Document;
  supportsCss?: () => boolean;
} = {}) {
  const emitted: Record<string, unknown>[] = [];
  const reported: unknown[] = [];
  const cached: unknown[] = [];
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
  const attach = (created: XVideoSummaryContentScriptLogic) =>
    created.attachEvents(events, {
      getUserId: () => userId ?? undefined,
      getHighlightColor: () => color,
      cacheEntities: (entities) => cached.push(...entities),
    });
  const { logic } = await setupLogicTest({}, () => {
    const created = new XVideoSummaryContentScriptLogic(deps);
    if (attachOnStart) {
      attach(created);
      created.onErrorListenerReady(listening);
    }
    return created;
  });
  return {
    logic,
    events,
    emitted,
    reported,
    cached,
    tracked,
    logoLoads,
    attach,
  };
}

const types = (events: Record<string, unknown>[]) =>
  events.map(({ type }) => type);

it("adds one button with the logo next to each play button", async () => {
  const first = post(1);
  const { logoLoads } = await start();
  const second = post(2);
  await settle();

  expect(buttons(first)).toHaveLength(1);
  expect(buttons(second)).toHaveLength(1);
  expect(logoLoads).toHaveLength(1);
  expect(
    first
      .querySelector(".player > div")!
      .innerHTML.replace(/ data-testid="ui-[^"]*"/g, "")
      .replace(/></g, ">\n<"),
  ).toMatchInlineSnapshot(`
    "<button id="play" data-testid="x" aria-label="Play" data-memex-x-video-summary-injected="true">
    <svg viewBox="0 0 9 9">
    <circle>
    </circle>
    <path>
    </path>
    </svg>
    </button>
    <button aria-label="Memex video actions" type="button" class="memex-x-video-summary-button" title="Memex video actions" style="background-color: transparent;">
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4 4" aria-hidden="true" focusable="false" width="18" height="18" style="display: block; color: white;">
    <path fill="currentColor" stroke="currentColor">
    </path>
    </svg>
    </button>"
  `);

  first.querySelector("#play")!.setAttribute("aria-label", "Pause");
  await settle();
  expect(buttons(first)).toHaveLength(1);
});

it("waits for the icon of a button and skips other buttons", async () => {
  await start();
  const root = show(
    `<button aria-label="Play"></button><p><button aria-label="Mute">${icon}</button></p>`,
  );
  await settle();
  expect(buttons()).toHaveLength(0);

  root.querySelector("button")!.innerHTML = icon;
  await settle();
  expect(buttons()).toHaveLength(1);
  root.querySelector("p button")!.setAttribute("aria-label", "Play");
  await settle();
  expect(buttons()).toHaveLength(2);
});

it("keeps the image when the logo cannot be used", async () => {
  for (const loadLogo of [
    () => Promise.reject(new Error("offline")),
    () => Promise.resolve("<p>not a logo</p>"),
  ]) {
    const { logic } = await start({ loadLogo });
    const root = post(1);
    await settle();
    const image = buttons(root)[0].querySelector("img")!;
    expect(image.getAttribute("src")).toMatch(/^extension:/);
    expect([image.width, image.height]).toEqual([18, 18]);
    void logic.cleanup();
    root.remove();
  }
});

it("places the button beside the large play button of a preview", async () => {
  const preview = `<div><button data-testid="playButton" aria-label="Play this video">${icon}</button></div>`;
  let supported = true;
  await start({ supportsCss: () => supported });
  const first = show(preview);
  const second = show(preview);
  await settle();
  const play = first.querySelector("button")!;
  const [button] = buttons(first);
  const anchor = play.style.getPropertyValue("anchor-name");

  expect(anchor).toMatch(/^--memex-x-play-\d+$/);
  expect(
    second.querySelector("button")!.style.getPropertyValue("anchor-name"),
  ).not.toBe(anchor);
  expect(button.style.getPropertyValue("position-anchor")).toBe(anchor);
  expect(button.style.position).toBe("absolute");
  expect(button.querySelector(":scope > svg")!.innerHTML).toBe(
    "<circle></circle>",
  );
  expect(button.querySelector("span > svg")!.getAttribute("width")).toBe("26");

  supported = false;
  const plain = show(preview);
  await settle();
  expect(buttons(plain)[0].style.position).toBe("");
});

it("opens the action menu with the video and its time", async () => {
  const { emitted } = await start();
  const root = post(1);
  await settle();
  const [button] = buttons();
  const video = root.querySelector("video")!;

  setTime(video, 12.5);
  expect(click(button).defaultPrevented).toBe(true);
  setTime(video, Number.NaN);
  click(button);
  video.remove();
  click(button);

  const menu = { type: "videoActionMenuRequested", targetElement: button };
  expect(emitted).toEqual([
    { ...menu, video, startTime: 12.5 },
    { ...menu, video, startTime: null },
    { ...menu, video: null, startTime: null },
  ]);
});

const request = (action: "ask" | "transcript" | "timestamp", more = {}) =>
  ({
    type: "videoActionRequested",
    action,
    targetElement: buttons()[0],
    ...more,
  }) as unknown as ExtUIEvent;

it("asks for a summary of a new post", async () => {
  const { events, emitted, cached, tracked } = await start();
  post(11);
  await settle();

  events.emit(request("ask"));
  await settle();

  const [entity] = cached as { id: string }[];
  expect(entity).toEqual({
    id: expect.any(String),
    external_id: "11",
    type: "twitter",
    url: "https://x.com/writer/status/11",
    author_name: "X",
    author_handle: "x",
    text: "1h A video post",
    media: [{ type: "video" }],
    tag_ids: [],
    created_at: NOW,
    updated_at: NOW,
    unsaved: true,
  });
  expect(emitted.slice(1)).toEqual([
    { type: "entityCreated", entity },
    {
      type: "sidebarOpen",
      tab: "summarize",
      selectorReferenceRouting: undefined,
      initEditor: { "memex-reference": { contentId: entity.id } },
      instantExecute: true,
    },
  ]);
  expect(tracked).toEqual([{ url: "https://x.com/writer/status/11" }]);
});

it("adds a stored post to the editor with the shift key", async () => {
  const { emitted, cached, tracked } = await start({ storedPage: page });
  post(11);
  await settle();

  click(buttons()[0], true);
  await settle();

  expect(cached).toEqual([{ ...page, unsaved: false }]);
  expect(emitted[1]).toMatchObject({
    type: "sidebarOpen",
    selectorReferenceRouting: "last-active-editor",
    instantExecute: false,
  });
  expect(tracked).toEqual([]);
});

it("reports each failure of a summary", async () => {
  const error = new Error("offline");
  const broken = await start({ findPage: () => Promise.reject(error) });
  post(11);
  await settle();
  broken.events.emit(request("ask"));
  await settle();
  void broken.logic.cleanup();
  const untracked = await start({ trackStart: () => Promise.reject(error) });
  untracked.events.emit(request("ask"));
  await settle();
  document.querySelector("article a")!.remove();
  untracked.events.emit(request("ask"));

  expect(broken.reported).toEqual([
    {
      type: "captureError",
      error,
      options: {
        context: "twitter-video-summary:resolve-tweet-entity",
        errorClass: "red",
      },
    },
  ]);
  expect(broken.emitted.at(-1)).toEqual({
    type: "showError",
    errorCategory: "red",
    message: "Could not load the X post for this video.",
  });
  expect(untracked.reported).toMatchObject([
    { options: { context: "onboarding X summary progress" } },
  ]);
  expect(untracked.emitted.at(-1)).toEqual({
    type: "showError",
    errorCategory: "yellow",
    message: "Could not find the X post for this video.",
  });
});

it("opens the transcript of the post", async () => {
  const { events, emitted } = await start();
  const root = post(11);
  await settle();

  events.emit(request("transcript"));
  root.querySelector("a")!.remove();
  events.emit(request("transcript"));

  expect(emitted.filter(({ type }) => type !== "videoActionRequested")).toEqual(
    [
      {
        type: "sidebarOpen",
        route: "transcript",
        mode: "sidebar",
        forceOpen: true,
        readerContent: {
          type: "twitter-video-transcript",
          sourceUrl: "https://x.com/writer/status/11",
        },
      },
      {
        type: "showError",
        errorCategory: "yellow",
        message: "Could not find the X post for this video.",
      },
    ],
  );
});

it("adds a note at a time of the video", async () => {
  const { events, emitted, cached } = await start({
    storedPage: page,
    color: 3,
  });
  const root = post(11);
  await settle();

  events.emit(request("timestamp", { startTime: 61.7 }));
  events.emit(request("timestamp"));
  events.emit(request("ask", { targetElement: root }));
  await settle();

  expect(cached).toHaveLength(2);
  const selector = cached[1] as { id: string };
  expect(selector).toMatchObject({
    type: "selector",
    target_id: "row-1",
    external_id: "11",
    start_time: 61,
    color: 3,
  });
  expect(emitted.filter(({ type }) => type !== "videoActionRequested")).toEqual(
    [
      { type: "entityCreated", entity: cached[0] },
      {
        type: "sidebarOpen",
        tab: "notes",
        selectorReferenceRouting: "new-note",
        initEditor: { "memex-reference": { contentId: selector.id } },
      },
    ],
  );
});

it("shows why a note was not added", async () => {
  const { events, emitted } = await start({ userId: null });
  const root = post(11);
  await settle();

  events.emit(request("timestamp", { startTime: 0 }));
  root.querySelector("a")!.remove();
  events.emit(request("timestamp", { startTime: 0 }));
  await settle();

  expect(emitted.filter(({ type }) => type === "showError")).toEqual([
    {
      type: "showError",
      errorCategory: "red",
      message:
        "Failed to add video timestamp: You need to be logged in to add notes",
    },
    {
      type: "showError",
      errorCategory: "yellow",
      message: "Could not find the X post for this video.",
    },
  ]);
});

it("adds the time of the active video for a shortcut", async () => {
  const { events, emitted, cached } = await start({ storedPage: page });
  const shortcut = {
    type: "videoTimestampReferenceRequested",
    routing: "last-active-editor",
  } as unknown as ExtUIEvent;
  events.emit(shortcut);
  await settle();
  const root = post(11);
  await settle();
  const frame = { left: 0, top: 0, right: 300, bottom: 300 };
  const place = (element: HTMLVideoElement) => {
    element.getBoundingClientRect = () =>
      ({ ...frame, width: 300, height: 300 }) as DOMRect;
  };
  // The video of a post without the button does not use another post.
  const other = show("<article><video></video></article>");
  place(other.querySelector("video")!);
  events.emit(shortcut);
  other.remove();
  const video = root.querySelector("video")!;
  place(video);
  setTime(video, 5);
  events.emit(shortcut);
  await settle();

  expect(types(emitted)).toEqual([
    "videoTimestampReferenceRequested",
    "showError",
    "videoTimestampReferenceRequested",
    "showError",
    "videoTimestampReferenceRequested",
    "entityCreated",
    "sidebarOpen",
  ]);
  expect(emitted[1].message).toBe("Could not find an X video on this page.");
  expect(emitted[6].selectorReferenceRouting).toBe("last-active-editor");
  expect(cached[1]).toMatchObject({ start_time: 5, color: 1 });
});

it("finds the post of each video in a quoted post", async () => {
  const urlOf = async (html: string, index = 0) => {
    const { events, emitted, logic } = await start();
    const root = show(html);
    await settle();
    events.emit(request("transcript", { targetElement: buttons(root)[index] }));
    void logic.cleanup();
    root.remove();
    return (emitted.at(-1)?.readerContent as { sourceUrl: string } | undefined)
      ?.sourceUrl;
  };
  const x = "https://x.com";
  const two = `<article>${status(1)}${status(1)}${player()}${status(2, "quoted")}${player()}${player()}</article>`;

  expect(await urlOf(two, 0)).toBe(`${x}/quoted/status/2`);
  expect(await urlOf(two, 1)).toBe(`${x}/writer/status/1`);
  expect(await urlOf(two, 2)).toBe(`${x}/writer/status/1`);
  expect(
    await urlOf(
      `<article><a href="https://other.example/a/status/5">a</a><a href="https://mobile.twitter.com/i/web/status/6/photo/1?s=1">b</a>${player()}</article>`,
    ),
  ).toBe(`${x}/i/web/status/6`);
  expect(await urlOf(`<div>${status(1)}${player()}</div>`)).toBeUndefined();
});

it("stops its work when it goes away", async () => {
  const { logic, events, emitted } = await start();
  void logic.cleanup();
  const root = post(1);
  await settle();
  expect(buttons(root)).toHaveLength(0);
  events.emit({
    type: "videoTimestampReferenceRequested",
    routing: "new-note",
  } as unknown as ExtUIEvent);
  await settle();

  expect(types(emitted)).toEqual(["videoTimestampReferenceRequested"]);
});

it("waits for the body of a page that still loads, until the stop", async () => {
  const pageWithoutBody = () => {
    const target = document.implementation.createHTMLDocument();
    target.body.remove();
    return target;
  };
  const buttonsWhenReady = async (target: Document) => {
    const body = target.createElement("body");
    body.innerHTML = `<article>${status(1)}${player()}</article>`;
    target.documentElement.append(body);
    target.dispatchEvent(new Event("DOMContentLoaded"));
    await settle();
    return buttons(target);
  };

  const target = pageWithoutBody();
  const { logic } = await start({ target });
  expect(await buttonsWhenReady(target)).toHaveLength(1);
  await logic.cleanup();

  const stoppedTarget = pageWithoutBody();
  const { logic: stopped, logoLoads } = await start({ target: stoppedTarget });
  await stopped.cleanup();
  expect(await buttonsWhenReady(stoppedTarget)).toHaveLength(0);
  expect(logoLoads).toEqual([]);
});

it.each(["ask", "timestamp"] as const)(
  "opens nothing for %s when it stops during the page lookup",
  async (action) => {
    let answer!: (value: unknown) => void;
    const { logic, events, emitted, cached, tracked } = await start({
      findPage: () => new Promise((resolve) => (answer = resolve)),
    });
    post(11);
    await settle();
    events.emit(request(action, { startTime: 5 }));
    await settle();
    void logic.cleanup();
    answer({ page });
    await settle();

    expect(types(emitted)).toEqual(["videoActionRequested"]);
    expect(cached).toEqual([]);
    expect(tracked).toEqual([]);
  },
);

it("works again after a restart, one time for each request", async () => {
  const { logic, events, emitted } = await start({ storedPage: page });
  await logic.cleanup();
  await logic.initialize();
  const root = post(11);
  await settle();
  expect(buttons(root)).toHaveLength(1);

  events.emit(request("ask"));
  await settle();
  expect(types(emitted)).toEqual([
    "videoActionRequested",
    "entityCreated",
    "sidebarOpen",
  ]);
});

it("shares the logo only until cleanup and ignores a late response after restart", async () => {
  const pending = Promise.withResolvers<string>();
  const signals: (AbortSignal | undefined)[] = [];
  const first = post(1);
  const { logic, logoLoads, reported } = await start({
    loadLogo: (signal) => {
      signals.push(signal);
      return signals.length === 1 ? pending.promise : Promise.resolve(LOGO);
    },
  });
  const second = post(2);
  await settle();
  expect(logoLoads).toHaveLength(1);
  await logic.cleanup();
  expect(signals[0]?.aborted).toBe(true);
  await logic.initialize();
  const current = post(3);
  pending.resolve(LOGO);
  await settle();

  for (const root of [first, second]) {
    expect(buttons(root)[0].querySelector("img")).toBeTruthy();
  }
  expect(logoLoads).toHaveLength(2);
  expect(buttons(current)[0].querySelector("svg")).toBeTruthy();
  expect(reported).toEqual([]);
});

it("reports one active logo failure for all waiting buttons", async () => {
  const error = new Error("Logo unavailable");
  const { reported, emitted } = await start({
    loadLogo: () => Promise.reject(error),
  });
  post(1);
  post(2);
  await settle();
  expect(reported).toEqual([expect.objectContaining({ error })]);
  expect(types(emitted)).toEqual(["showError"]);
});

it("waits for the error listener after attaching the X actions", async () => {
  post(1);
  post(2);
  const error = new Error("Logo unavailable");
  const { logic, attach, reported, emitted } = await start({
    attachOnStart: false,
    loadLogo: () => Promise.reject(error),
  });
  await settle();
  expect(reported).toEqual([expect.objectContaining({ error })]);
  expect(emitted).toEqual([]);
  logic.onErrorListenerReady(AbortSignal.abort());
  attach(logic);
  attach(logic);
  expect(emitted).toEqual([]);
  logic.onErrorListenerReady(listening);
  logic.onErrorListenerReady(listening);
  await settle();
  expect(emitted).toEqual([
    expect.objectContaining({ type: "showError", errorCategory: "red" }),
  ]);
  expect(reported).toHaveLength(1);
});

it("discards an early logo failure when the session stops", async () => {
  post(1);
  const { logic, attach, reported, emitted } = await start({
    attachOnStart: false,
    loadLogo: () => Promise.reject(new Error("Logo unavailable")),
  });
  await settle();
  expect(reported).toHaveLength(1);
  const cleanup = logic.cleanup();
  attach(logic);
  await cleanup;
  await logic.initialize();
  attach(logic);
  logic.onErrorListenerReady(listening);
  await settle();
  expect(emitted).toEqual([]);
});
