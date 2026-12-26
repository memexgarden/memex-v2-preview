// @vitest-environment jsdom
// @vitest-environment-options {"url": "https://www.linkedin.com/feed/"}
import { EventEmitter } from "@app/common/features/core/events/event-emitter";
import { setupLogicTest } from "@/features/core/tests/full-application";
import type { ExtUIEvent } from "@/features/core/live/ui/types";
import { createPageStateAccountReader } from "@/features/core/utils/save-account";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { LinkedInContentScriptLogic } from "./linkedin-content-script-logic";

const FEED = "https://www.linkedin.com/feed/update";
const post = (id: number) => `urn:li:activity:${id}`;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
});
afterEach(() => {
  document.body.innerHTML = "";
  window.history.replaceState({}, "", "/feed/");
  vi.useRealTimers();
});

/** The browser object `target`, with other values for some properties. */
const withProperties = <Target extends object>(
  target: Target,
  properties: Record<string, unknown>,
): Target =>
  new Proxy(target, {
    get(_, key) {
      const value: unknown =
        typeof key === "string" && key in properties
          ? properties[key]
          : Reflect.get(target, key, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });

const item = (label: string, href?: string) => {
  const tag = href ? "a" : "div";
  return `<${tag} role="menuitem" ${href ? `href="${href}" target="_top"` : ""} componentkey="k"><svg id="embed-small" componentkey="i"></svg><div><p>${label}</p></div></${tag}>`;
};
const embedHref = (urn: string) =>
  `/preload/embed-modal/?targetUrn=${encodeURIComponent(urn)}`;
const feedMenu = (urn: string) =>
  item("Save") + item("Embed this post", embedHref(urn));

function show(html: string, parent: Element = document.body): HTMLElement {
  const menu = document.createElement("div");
  menu.innerHTML = html;
  parent.append(menu);
  return menu;
}

async function start({
  save = () => Promise.resolve({ id: "row-1" }),
  withEvents = true,
  page = document,
}: {
  save?: (input: unknown) => Promise<unknown>;
  withEvents?: boolean;
  page?: Document;
} = {}) {
  const saves: unknown[] = [];
  const emitted: Record<string, unknown>[] = [];
  const reported: unknown[] = [];
  const logged: unknown[] = [];
  const deps = {
    document: page,
    readSaveAccount: createPageStateAccountReader(() => null),
    services: { logger: { error: (message: string) => logged.push(message) } },
    bgModules: {
      pageInteractions: {
        saveContentEntity: (input: unknown) => {
          saves.push(input);
          return save(input);
        },
      },
      errorHandling: {
        events: { emitDetached: (event: unknown) => reported.push(event) },
      },
    },
  } as unknown as ConstructorParameters<typeof LinkedInContentScriptLogic>[0];
  const { logic } = await setupLogicTest({}, () => {
    const created = new LinkedInContentScriptLogic(deps);
    if (withEvents) {
      const events = new EventEmitter<ExtUIEvent>();
      events.listen((event) => {
        emitted.push(event as unknown as Record<string, unknown>);
      });
      created.attachEvents(events);
    }
    return created;
  });
  return { logic, saves, emitted, reported, logged };
}

/** Lets the mutation observer and the finished saves run. */
const settle = async () => {
  for (let turn = 0; turn < 5; turn += 1) {
    await new Promise((resolve) => setImmediate(resolve));
  }
};
const labels = (menu: Element) =>
  Array.from(menu.querySelectorAll('[role="menuitem"] p'), (label) =>
    label.textContent?.trim(),
  );
const byClass = (name: string, root: ParentNode = document) =>
  root.querySelector<HTMLElement>(`.memex-linkedin-${name}`)!;
const saveItem = () => byClass("save-post-menu-item");
const press = (target: Element, key: string) =>
  target.dispatchEvent(
    new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }),
  );
const click = (target: Element) => {
  const event = new MouseEvent("click", { bubbles: true, cancelable: true });
  target.dispatchEvent(event);
  return event;
};
const statuses = (events: Record<string, unknown>[]) =>
  events.map(({ type, status }) => [type, status]);

it("adds the save and open items to a menu that opens later", async () => {
  await start();
  const menu = show(feedMenu(post(1)));
  await settle();

  expect(labels(menu)).toEqual([
    "Save",
    "Save to Memex",
    "Open Post in new Tab",
    "Embed this post",
  ]);
  expect(saveItem().getAttribute("href")).toBe(`${FEED}/${post(1)}/`);
  const shape = (element: Element) =>
    element.outerHTML
      .replace(/<svg([^>]*)>.*?<\/svg>/gs, "<svg$1/>")
      .replace(/ data-testid="[^"]*"/g, "")
      .replace(/></g, ">\n<");
  expect(shape(saveItem())).toMatchInlineSnapshot(`
    "<a role="menuitem" href="https://www.linkedin.com/feed/update/urn:li:activity:1/" class="memex-linkedin-save-post-menu-item" data-linkedin-post-urn="urn:li:activity:1" data-linkedin-post-url="https://www.linkedin.com/feed/update/urn:li:activity:1/" data-load-state="pristine">
    <svg width="24" height="24" data-supported-dps="24x24" style="display: block; width: 24px; height: 24px; min-width: 24px; flex: 0 0 24px;" aria-hidden="true" viewBox="0 0 422 488" fill="currentColor"/>
    <div style="align-items: center; column-gap: 8px; display: flex; flex-direction: row; flex-wrap: nowrap; min-width: 0;">
    <p style="flex: 0 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">Save to Memex</p>
    <span class="memex-linkedin-add-tags-pill" data-linkedin-post-url="https://www.linkedin.com/feed/update/urn:li:activity:1/" role="button" tabindex="0" aria-label="Add tags to saved Memex post" style="align-items: center; box-sizing: border-box; cursor: pointer; display: inline-flex; height: 22px; margin-left: 0px; padding: 2px 8px; position: relative; white-space: nowrap; z-index: 1;">Add tags</span>
    </div>
    </a>"
  `);
  expect(shape(byClass("open-post-menu-item"))).toMatchInlineSnapshot(`
    "<a role="menuitem" href="https://www.linkedin.com/feed/update/urn:li:activity:1/" target="_blank" class="memex-linkedin-open-post-menu-item" rel="noopener noreferrer" data-linkedin-post-urn="urn:li:activity:1" data-linkedin-post-url="https://www.linkedin.com/feed/update/urn:li:activity:1/">
    <svg width="24" height="24" data-supported-dps="24x24" style="display: block; width: 24px; height: 24px; flex: 0 0 24px; min-width: 24px;" aria-hidden="true" viewBox="0 0 24 24" fill="currentColor"/>
    <div>
    <p>Open Post in new Tab</p>
    </div>
    </a>"
  `);
});

it("keeps one set of items and follows a new post", async () => {
  const { saves } = await start();
  const menu = show(feedMenu(post(1)));
  await settle();
  click(saveItem());
  await settle();
  menu.setAttribute("class", "again");
  await settle();

  expect(labels(menu)).toHaveLength(4);
  expect(saveItem().dataset.loadState).toBe("success");

  menu.querySelectorAll("a")[2].setAttribute("href", embedHref(post(2)));
  menu.setAttribute("class", "new-post");
  await settle();

  expect(labels(menu)[1]).toBe("Save to Memex");
  expect(saveItem().getAttribute("href")).toBe(`${FEED}/${post(2)}/`);
  expect(byClass("add-tags-pill").dataset.linkedinPostUrl).toBe(
    `${FEED}/${post(2)}/`,
  );
  expect(byClass("open-post-menu-item").getAttribute("href")).toBe(
    `${FEED}/${post(2)}/`,
  );
  expect(saves).toHaveLength(1);
});

it("saves the post once and shows the progress", async () => {
  let finish: (entity: unknown) => void = () => {};
  const { saves, emitted } = await start({
    save: () => new Promise((resolve) => (finish = resolve)),
  });
  show(feedMenu(post(1)));
  await settle();

  expect(click(saveItem()).defaultPrevented).toBe(true);
  click(saveItem());
  expect(labels(document.body)[1]).toBe("Saving...");
  expect(saveItem().getAttribute("aria-busy")).toBe("true");
  finish({ id: "row-1" });
  await settle();
  click(saveItem());

  expect(saves).toEqual([
    {
      data: { type: "linkedin", url: `${FEED}/${post(1)}/` },
      responseMode: "content",
      waitForFetch: true,
      waitForEnrichment: false,
    },
  ]);
  expect(labels(document.body)[1]).toBe("Saved to Memex");
  expect(saveItem().getAttribute("aria-disabled")).toBe("true");
  expect(saveItem().hasAttribute("aria-busy")).toBe(false);
  expect(statuses(emitted)).toEqual([
    ["showSaveNotification", "saving"],
    ["showSaveNotification", "success"],
    ["onboarding_completeSubsteps", undefined],
  ]);
  expect(emitted[1].saveRequest).toMatchObject({
    ...(emitted[0].saveRequest as object),
    entity: { id: "row-1" },
  });
});

it("reports a failed save and lets the reader try again", async () => {
  const error = new Error("offline");
  const { saves, emitted, reported, logged } = await start({
    save: () => Promise.reject(error),
  });
  show(feedMenu(post(1)));
  await settle();

  press(saveItem(), "a");
  expect(saves).toHaveLength(0);
  press(saveItem(), "Enter");
  await settle();
  expect(labels(document.body)[1]).toBe("Error saving");
  press(saveItem(), " ");
  await settle();

  expect(saves).toHaveLength(2);
  expect(statuses(emitted).slice(0, 2)).toEqual([
    ["showSaveNotification", "saving"],
    ["showSaveNotification", "error"],
  ]);
  expect(reported[0]).toEqual({
    type: "captureError",
    error,
    options: { context: "linkedin:save-post", errorClass: "red" },
  });
  expect(logged[0]).toBe("Memex: Failed to save LinkedIn post");
});

it("does not mark a different post as saved", async () => {
  let finish: (entity: unknown) => void = () => {};
  const { emitted } = await start({
    save: () => new Promise((resolve) => (finish = resolve)),
  });
  const menu = show(feedMenu(post(1)));
  await settle();
  click(saveItem());
  menu.querySelectorAll("a")[2].setAttribute("href", embedHref(post(2)));
  menu.setAttribute("class", "new-post");
  await settle();
  finish({});
  await settle();

  expect(saveItem().dataset.loadState).toBe("pristine");
  expect(statuses(emitted)[1]).toEqual(["showSaveNotification", "success"]);
});

it("sends the quoted post of a reshare or of a link", async () => {
  const quotedOf = async (inside: string, outside = "") => {
    const { saves, logic } = await start();
    document.body.innerHTML = `${outside}<article>${inside}<div class="menu"></div></article>`;
    show(feedMenu(post(1)), document.querySelector(".menu")!);
    await settle();
    click(saveItem());
    void logic.cleanup();
    return (saves[0] as { data: { quoted_post_url?: string } }).data
      .quoted_post_url;
  };
  const link = (urn: string) => `<a href="/feed/update/${urn}/?x=1">post</a>`;

  expect(
    await quotedOf(
      `${link(post(5))}<div class="feed-reshare-content" data-attributed-urn="${post(1)}" data-activity-urn="urn:li:ugcPost:7"></div>`,
    ),
  ).toBe(`${FEED}/urn:li:ugcPost:7/`);
  expect(await quotedOf(link(post(1)) + link(post(6)))).toBe(
    `${FEED}/${post(6)}/`,
  );
  expect(await quotedOf(link(post(1)))).toBeUndefined();
});

it("finds the post when the menu is outside of it", async () => {
  const { saves } = await start();
  show(
    `<article><a href="/feed/update/${post(8)}/">x</a></article><article data-urn="${post(1)}"><a href="/feed/update/${post(9)}/">x</a></article>`,
  );
  show(feedMenu(post(1)));
  await settle();
  click(saveItem());

  expect(saves).toMatchObject([
    { data: { quoted_post_url: `${FEED}/${post(9)}/` } },
  ]);
});

it("opens the post in a new tab", async () => {
  const opened: unknown[][] = [];
  const open = (...args: unknown[]) => {
    opened.push(args);
    return null;
  };
  const { logged } = await start({
    page: withProperties(document, {
      defaultView: withProperties(window, { open }),
    }),
  });
  show(feedMenu(post(1)));
  await settle();
  const openItem = byClass("open-post-menu-item");

  click(openItem);
  press(openItem, "x");
  press(openItem, "Enter");
  delete openItem.dataset.linkedinPostUrl;
  click(openItem);

  expect(opened).toEqual([
    [`${FEED}/${post(1)}/`, "_blank", "noopener,noreferrer"],
    [`${FEED}/${post(1)}/`, "_blank", "noopener,noreferrer"],
  ]);
  expect(logged).toEqual(["Memex: Could not find LinkedIn post URL to open"]);
});

it("asks for tags once for each press and hides the press from LinkedIn", async () => {
  const { emitted, saves } = await start();
  const menu = show(feedMenu(post(1)));
  await settle();
  const seen: string[] = [];
  const names = ["pointerdown", "pointerup", "mouseup", "click"];
  for (const name of names) {
    menu.addEventListener(name, () => seen.push(name));
  }
  const pill = byClass("add-tags-pill");
  const onWindow = () => seen.push("window");
  window.addEventListener("pointerdown", onWindow, true);
  const pressPill = () => {
    for (const name of names) {
      pill.dispatchEvent(new Event(name, { bubbles: true, cancelable: true }));
    }
    vi.runAllTimers();
  };

  pressPill();
  vi.advanceTimersByTime(599);
  pressPill();
  expect(emitted).toEqual([
    {
      type: "linkedinPostTagPickerRequested",
      postUrl: `${FEED}/${post(1)}/`,
      targetElement: pill,
    },
  ]);
  vi.advanceTimersByTime(1);
  press(pill, "Tab");
  press(pill, "Enter");
  vi.runAllTimers();
  expect(emitted).toHaveLength(2);
  window.removeEventListener("pointerdown", onWindow, true);
  expect(seen).toEqual([]);
  expect(saves).toEqual([]);
});

it("forgets a press when the menu or the script goes away", async () => {
  const { emitted, logic } = await start();
  const menu = show(feedMenu(post(1)));
  await settle();
  const pressPill = () => {
    vi.advanceTimersByTime(600);
    byClass("add-tags-pill", menu).dispatchEvent(
      new Event("pointerup", { bubbles: true, cancelable: true }),
    );
  };

  pressPill();
  menu.remove();
  vi.runAllTimers();
  document.body.append(menu);
  pressPill();
  void logic.cleanup();
  vi.runAllTimers();
  pressPill();
  vi.runAllTimers();

  expect(emitted).toEqual([]);
});

it("logs a press that cannot open the tags", async () => {
  const { logged } = await start({ withEvents: false });
  show(feedMenu(post(1)));
  await settle();
  const pill = byClass("add-tags-pill");
  const pressPill = () => {
    vi.advanceTimersByTime(600);
    pill.dispatchEvent(new Event("touchend", { bubbles: true }));
    vi.runAllTimers();
  };

  pressPill();
  delete pill.dataset.linkedinPostUrl;
  pressPill();

  expect(logged).toEqual([
    "Memex: Could not open LinkedIn tag picker",
    "Memex: Could not find LinkedIn post URL to tag",
  ]);
});

const reportHref = "/preload/report-in-modal/?contentSource=GROUPS_POST";

it("shows that a private group post cannot be saved", async () => {
  const { saves } = await start();
  const menu = show(item("Save") + item("Report", reportHref));
  await settle();
  menu.setAttribute("class", "again");
  await settle();
  const privateItem = byClass("private-post-menu-item");

  expect(labels(menu)).toEqual([
    "Save",
    "Private post - can't be saved to Memex",
    "Report",
  ]);
  expect(privateItem.getAttribute("aria-disabled")).toBe("true");
  expect(click(privateItem).defaultPrevented).toBe(true);
  expect(press(privateItem, "Enter")).toBe(false);
  expect(saves).toEqual([]);

  // The same menu can show a public post later.
  menu.querySelector("a")!.setAttribute("href", embedHref(post(1)));
  menu.setAttribute("class", "public");
  await settle();
  expect(labels(menu)).toEqual([
    "Save",
    "Save to Memex",
    "Open Post in new Tab",
    "Report",
  ]);
  for (const link of menu.querySelectorAll('a[href*="embed-modal"]')) {
    link.setAttribute("href", reportHref);
  }
  menu.setAttribute("class", "private");
  await settle();
  expect(labels(menu)).toEqual([
    "Save",
    "Private post - can't be saved to Memex",
    "Report",
  ]);
});

it("leaves other menus alone", async () => {
  await start();
  const menus = [
    item("Save") + item("Report", "/preload/report-in-modal/?contentSource=X"),
    item("Save") + item("Embed", "/preload/embed-modal/?targetUrn=urn:li:x:1"),
    item("Unsave") + item("Embed", embedHref(post(1))),
  ].map((html) => show(html));
  const group = show(feedMenu(post(1)) + item("Report", reportHref));
  await settle();

  expect(menus.map((menu) => labels(menu).length)).toEqual([2, 2, 2]);
  // A public post in a group can be saved.
  expect(byClass("private-post-menu-item", group)).toBeNull();
});

const detailMenu = `<div class="feed-shared-control-menu__content artdeco-dropdown__content--is-open" aria-hidden="false" aria-label="Control Menu Options"><ul><li class="feed-shared-control-menu__item"><div role="button"><span data-token-id="1" id="icon"></span><div><h5 class="feed-shared-control-menu__headline"> Save </h5></div></div></li><li class="feed-shared-control-menu__item"><div role="button"><h5 class="feed-shared-control-menu__headline">Copy</h5></div></li></ul></div>`;

it("adds a row to the menu of an open post", async () => {
  window.history.replaceState({}, "", "/posts/writer_title-ugcPost-12-abc");
  const { saves } = await start();
  const menu = show(detailMenu);
  await settle();
  const rows = () =>
    Array.from(menu.querySelectorAll("li"), (row) => row.textContent?.trim());

  expect(rows()).toEqual(["Save", "Save to MemexAdd tags", "Copy"]);
  const icon = saveItem().querySelector("svg")!;
  expect(icon.getAttribute("data-token-id")).toBe("1");
  expect(icon.id).toBe("");
  expect(icon.style.width).toBe("24px");
  click(saveItem());
  await settle();
  expect(rows()[1]).toBe("Saved to MemexAdd tags");

  window.history.replaceState({}, "", `/feed/update/${post(13)}/`);
  menu.firstElementChild!.append(document.createElement("hr"));
  await settle();
  expect(rows()).toEqual(["Save", "Save to MemexAdd tags", "Copy"]);
  press(saveItem(), "Enter");

  expect(saves).toMatchObject([
    { data: { url: `${FEED}/urn:li:ugcPost:12/` } },
    { data: { url: `${FEED}/${post(13)}/` } },
  ]);
});

it("needs the address of a post for the menu of an open post", async () => {
  await start();
  const menu = show(detailMenu);
  await settle();

  expect(menu.querySelectorAll("li")).toHaveLength(2);
});

it("starts when the page is ready and only on LinkedIn", async () => {
  const pageOf = (hostname: string) => {
    const page = document.implementation.createHTMLDocument();
    page.body.remove();
    const origin = `https://${hostname}`;
    const location = { hostname, href: `${origin}/`, origin };
    return withProperties(page, { location });
  };
  const labelsWhenReady = async (hostname: string, dispose = false) => {
    const page = pageOf(hostname);
    const { logic } = await start({ page });
    const body = page.createElement("body");
    body.innerHTML = feedMenu(post(1));
    page.documentElement.append(body);
    if (dispose) {
      void logic.cleanup();
    }
    page.dispatchEvent(new Event("DOMContentLoaded"));
    void logic.cleanup();
    return labels(body).length;
  };

  expect(await labelsWhenReady("de.linkedin.com")).toBe(4);
  expect(await labelsWhenReady("notlinkedin.com")).toBe(2);
  expect(await labelsWhenReady("linkedin.com", true)).toBe(2);

  const { logic } = await start();
  void logic.cleanup();
  const menu = show(feedMenu(post(1)));
  await settle();
  expect(labels(menu)).toHaveLength(2);
});

it("works again after a restart", async () => {
  const { logic, emitted } = await start();
  await logic.cleanup();
  await logic.initialize();
  const menu = show(feedMenu(post(1)));
  await settle();
  expect(labels(menu)).toHaveLength(4);

  click(byClass("add-tags-pill", menu));
  vi.runAllTimers();
  expect(emitted).toHaveLength(1);
});
