// @vitest-environment happy-dom
// @vitest-environment-options { "url": "https://www.reddit.com/r/books/" }
import { afterEach, describe, expect, it, vi } from "vitest";
import { RedditInjectionLogic } from "./reddit-injection-logic";

// Only a build makes the styles for shadow roots.
vi.mock("@/features/ui-theme/utils/shadow-root-styles", () => ({
  attachUiStylesToShadowRoot: vi.fn(),
}));

// Addresses of public posts, and the element structure of a public feed on
// 2026-12-25: a post holds its action row in its own shadow root.
const BOOK_POST =
  "/r/Supplements/comments/1n7e3n9/largest_summary_of_supplements_for_depression/";
const OTHER_POST =
  "/r/wallstreetbets/comments/1yt9xja/heres_what_anthropic_is_worth/";
const HYDRATION_EVENT = "memex:reddit-posts-hydrated";
const FULL_SCAN_INTERVAL_MS = 3_000;

function createLogic() {
  const connection = Promise.withResolvers<void>();
  const notifyWhenCustomElementDefined = vi.fn(() => connection.promise);
  const captureError = vi.fn();
  const logic = new RedditInjectionLogic({
    services: {},
    storage: {},
    globalLogic: {},
    bgModules: {
      webExtension: { notifyWhenCustomElementDefined },
      errorHandling: { events: { emitDetached: captureError } },
    },
    initialInputs: {},
  } as never);
  return { logic, connection, notifyWhenCustomElementDefined, captureError };
}

function element(
  tagName: string,
  attributes: Record<string, string> = {},
  children: Element[] = [],
): HTMLElement {
  const el = document.createElement(tagName);
  for (const [name, value] of Object.entries(attributes)) {
    el.setAttribute(name, value);
  }
  el.append(...children);
  return el;
}

const actionRow = () => element("div", { "data-testid": "action-row" });

function addShadowRoot(host: Element, children: Element[]): void {
  host.attachShadow({ mode: "open" }).append(...children);
}

function feedPost(permalink: string, row: Element = actionRow()): HTMLElement {
  const post = element("shreddit-post", { permalink });
  addShadowRoot(post, [element("rpl-action-bar", {}, [row])]);
  return post;
}

const containersIn = (root: Element | ShadowRoot | null) => [
  ...(root?.querySelectorAll(".memex-reddit-button-container") ?? []),
];

const twoFrames = () =>
  new Promise((resolve) =>
    requestAnimationFrame(() => requestAnimationFrame(resolve)),
  );

let openLogic: RedditInjectionLogic | null = null;

/** Opens a page with these elements and waits for the first scan. */
async function openPage(...elements: Element[]) {
  document.body.append(...elements);
  const { logic, connection } = createLogic();
  openLogic = logic;
  connection.resolve();
  await logic.initialize();
  await twoFrames();
  return logic;
}

const permalinks = (logic: RedditInjectionLogic) =>
  logic.state.posts.map((post) => post.permalink);

afterEach(async () => {
  await openLogic?.cleanup();
  openLogic = null;
  document.body.replaceChildren();
  window.history.replaceState(null, "", "/r/books/");
  vi.useRealTimers();
});

describe("RedditInjectionLogic", () => {
  it("reports a failed connection while the page is open", async () => {
    const { logic, connection, captureError } = createLogic();
    await logic.initialize();
    connection.reject(new Error("no receiver"));
    await vi.waitFor(() => expect(logic.state.connectState).toBe("error"));

    expect(captureError).toHaveBeenCalledTimes(1);
    await logic.cleanup();
  });

  it("does not report a connection that fails after the page closes", async () => {
    const setup = createLogic();
    await setup.logic.initialize();
    expect(setup.notifyWhenCustomElementDefined).toHaveBeenCalledTimes(1);

    await setup.logic.cleanup();
    setup.connection.reject(new Error("no receiver"));
    await setup.connection.promise.catch(() => undefined);
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(setup.captureError).not.toHaveBeenCalled();
  });
});

describe("Reddit post buttons", () => {
  it("gives each post one button at the start of its action row and none to comments", async () => {
    const row = actionRow();
    row.append(element("button"));
    const comment = element("shreddit-comment", {}, [
      element("div", { slot: "actionRow", "data-testid": "action-row" }),
    ]);
    const logic = await openPage(feedPost(BOOK_POST, row), comment);

    expect(permalinks(logic)).toEqual([BOOK_POST]);
    expect(row.firstElementChild).toBe(logic.state.posts[0].container);
    expect(containersIn(comment)).toHaveLength(0);

    document.body.append(feedPost(OTHER_POST));
    await twoFrames();
    expect(permalinks(logic)).toEqual([BOOK_POST, OTHER_POST]);
  });

  it("gives a post one button when it has nested action rows", async () => {
    const inner = actionRow();
    const outer = element("div", { slot: "actionRow" }, [inner]);
    const logic = await openPage(feedPost(BOOK_POST, outer));

    expect(permalinks(logic)).toEqual([BOOK_POST]);
    expect(containersIn(inner)).toHaveLength(0);
  });

  it("does not read existing posts again when unrelated content arrives", async () => {
    const existing = feedPost(BOOK_POST);
    const { shadowRoot } = existing;
    let reads = 0;
    Object.defineProperty(existing, "shadowRoot", {
      get: () => {
        reads += 1;
        return shadowRoot;
      },
    });
    const logic = await openPage(existing);
    expect(reads).toBeGreaterThan(0);

    reads = 0;
    document.body.append(element("div"), feedPost(OTHER_POST));
    await twoFrames();
    expect(permalinks(logic)).toEqual([BOOK_POST, OTHER_POST]);
    expect(reads).toBe(0);
  });
});

describe("Reddit content that changes after it was added", () => {
  it("finds a post whose shadow root arrives with its component", async () => {
    const post = element("shreddit-post", { permalink: BOOK_POST });
    const logic = await openPage(post);
    expect(logic.state.posts).toEqual([]);

    addShadowRoot(post, [actionRow()]);
    document.dispatchEvent(new Event(HYDRATION_EVENT));
    await twoFrames();
    expect(permalinks(logic)).toEqual([BOOK_POST]);
  });

  it("finds a shadow root that no event reports soon after the page changes", async () => {
    vi.useFakeTimers();
    const host = element("rpl-action-bar");
    document.body.append(
      element("shreddit-post", { permalink: BOOK_POST }, [host]),
    );
    const { logic } = createLogic();
    openLogic = logic;
    void logic.initialize();
    await vi.advanceTimersByTimeAsync(100);

    addShadowRoot(host, [actionRow()]);
    document.body.append(element("div"));
    await vi.advanceTimersByTimeAsync(FULL_SCAN_INTERVAL_MS + 100);
    expect(permalinks(logic)).toEqual([BOOK_POST]);

    // The page is idle now, so nothing may keep running.
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([
    ["slot", "actionRow"],
    ["data-testid", "action-row"],
    ["data-testid", "seeker-post-info-row"],
    ["data-test-id", "seeker-post-info-row"],
  ])("finds a row that gets %s=%s later", async (name, value) => {
    const row = element("div");
    const logic = await openPage(feedPost(BOOK_POST, row));
    expect(logic.state.posts).toEqual([]);

    row.setAttribute(name, value);
    await twoFrames();
    expect(permalinks(logic)).toEqual([BOOK_POST]);
  });

  it.each(["permalink", "content-href"])(
    "finds a post that gets its %s later",
    async (name) => {
      const post = element("shreddit-post");
      addShadowRoot(post, [actionRow()]);
      const logic = await openPage(post);
      expect(logic.state.posts).toEqual([]);

      post.setAttribute(name, BOOK_POST);
      await twoFrames();
      expect(permalinks(logic)).toEqual([BOOK_POST]);
    },
  );

  it("finds an action row that is added inside an existing post", async () => {
    const post = element("shreddit-post", { permalink: BOOK_POST });
    addShadowRoot(post, [element("div")]);
    const logic = await openPage(post);

    post.shadowRoot!.firstElementChild!.append(actionRow());
    await twoFrames();
    expect(permalinks(logic)).toEqual([BOOK_POST]);
  });

  it("finds an action row when a post is added around it", async () => {
    const row = actionRow();
    const logic = await openPage(row);
    expect(logic.state.posts).toEqual([]);

    const post = element("shreddit-post", { permalink: BOOK_POST });
    row.replaceWith(post);
    post.append(row);
    await twoFrames();
    expect(permalinks(logic)).toEqual([BOOK_POST]);
  });

  it("uses the info row when it is there before the action row", async () => {
    const infoRow = element("div", { "data-testid": "seeker-post-info-row" });
    const post = element("shreddit-post", { permalink: BOOK_POST }, [infoRow]);
    const logic = await openPage(post);
    expect(infoRow.firstElementChild).toBe(logic.state.posts[0].container);

    addShadowRoot(post, [actionRow()]);
    document.dispatchEvent(new Event(HYDRATION_EVENT));
    await twoFrames();
    expect(permalinks(logic)).toEqual([BOOK_POST]);
    expect(containersIn(post.shadowRoot)).toHaveLength(0);
  });

  it("keeps the one button when the info row arrives after the action row", async () => {
    const post = feedPost(BOOK_POST);
    const logic = await openPage(post);
    const [button] = logic.state.posts;

    post.append(element("div", { "data-testid": "seeker-post-info-row" }));
    await twoFrames();
    expect(logic.state.posts).toEqual([button]);
    expect(containersIn(post)).toHaveLength(0);
  });
});

describe("Reddit posts that leave, move or change", () => {
  it("forgets a removed post and gives it a new button when Reddit puts it back", async () => {
    const post = feedPost(BOOK_POST);
    const logic = await openPage(post);
    const [{ id }] = logic.state.posts;

    post.remove();
    await twoFrames();
    expect(logic.state.posts).toEqual([]);
    expect(containersIn(post.shadowRoot)).toHaveLength(0);

    document.body.append(post);
    await twoFrames();
    expect(permalinks(logic)).toEqual([BOOK_POST]);
    expect(logic.state.posts[0].id).not.toBe(id);
    expect(containersIn(post.shadowRoot)).toEqual([
      logic.state.posts[0].container,
    ]);
  });

  it("keeps the same button when Reddit moves a post", async () => {
    const post = feedPost(BOOK_POST);
    const feed = element("shreddit-feed");
    const logic = await openPage(post, feed);
    const before = logic.state.posts;

    feed.append(post);
    await twoFrames();
    expect(logic.state.posts).toEqual(before);
    expect(containersIn(post.shadowRoot)).toHaveLength(1);
  });

  it("puts the button back when Reddit clears or replaces the action row", async () => {
    const post = feedPost(BOOK_POST);
    const logic = await openPage(post);
    const bar = post.shadowRoot!.firstElementChild!;

    bar.firstElementChild!.replaceChildren();
    await twoFrames();
    expect(permalinks(logic)).toEqual([BOOK_POST]);
    expect(containersIn(post.shadowRoot)).toHaveLength(1);

    bar.replaceChildren(actionRow());
    await twoFrames();
    expect(permalinks(logic)).toEqual([BOOK_POST]);
    expect(containersIn(post.shadowRoot)).toHaveLength(1);
  });

  it("saves the new post when Reddit reuses a post element", async () => {
    const post = feedPost(BOOK_POST);
    const logic = await openPage(post);

    post.setAttribute("permalink", OTHER_POST);
    await twoFrames();
    expect(permalinks(logic)).toEqual([OTHER_POST]);
    expect(containersIn(post.shadowRoot)).toEqual([
      logic.state.posts[0].container,
    ]);
  });

  it("follows a navigation inside the page for a row without a post", async () => {
    const logic = await openPage(actionRow());
    expect(logic.state.posts).toEqual([]);

    window.history.pushState(null, "", BOOK_POST);
    document.body.append(element("div"));
    await twoFrames();
    expect(permalinks(logic)).toEqual(["/r/Supplements/comments/1n7e3n9"]);
  });

  it("finds a post among more changes than it keeps for one scan", async () => {
    const logic = await openPage();

    for (let i = 0; i < 5_001; i += 1) document.body.append(element("i"));
    document.body.append(feedPost(BOOK_POST));
    await twoFrames();
    expect(permalinks(logic)).toEqual([BOOK_POST]);
  });

  it("leaves nothing after a disconnect and starts again on reconnect", async () => {
    const post = feedPost(BOOK_POST);
    const logic = await openPage(post);

    logic.disconnectInjection();
    document.body.append(feedPost(OTHER_POST));
    document.dispatchEvent(new Event(HYDRATION_EVENT));
    await twoFrames();
    expect(logic.state.posts).toEqual([]);
    expect(containersIn(post.shadowRoot)).toHaveLength(0);

    void logic.connectInjection();
    await twoFrames();
    expect(permalinks(logic)).toEqual([BOOK_POST, OTHER_POST]);
  });
});
