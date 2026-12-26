import { Virtualizer } from "@tanstack/react-virtual";
import { beforeAll, describe, expect, it, vi } from "vitest";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import type { SearchResultEntity } from "./logic";
import { loadGridCardHeightModel } from "./prepaint-text-height";
import {
  SearchResultCardLayouts,
  type SearchResultCardLayoutInputs,
} from "./search-result-card-layouts";
import type {
  MeasuredGridItemHeight,
  SearchResultsListItem,
  SearchResultsVirtualItem,
} from "./search-result-types";

// Node has no canvas. A fixed glyph width makes the text layout deterministic.
class FakeOffscreenCanvas {
  getContext() {
    return {
      font: "",
      measureText: (text: string) => ({ width: text.length * 8 }),
    };
  }
}
vi.stubGlobal("OffscreenCanvas", FakeOffscreenCanvas);

const LONG_TEXT = "A sentence about the saved item. ".repeat(12);
const LAYOUT_KEY = "layout";

const card = (fields: Record<string, unknown>) =>
  ({ tag_ids: [], ...fields }) as unknown as SearchResultEntity;
const cached = (fields: Record<string, unknown>) =>
  ({ ...fields }) as unknown as ContentEntity;
const listItem = (item: SearchResultsListItem): SearchResultsVirtualItem => ({
  kind: "result",
  item,
  originalIndex: 0,
});

const inputsWith = (
  changes: Partial<SearchResultCardLayoutInputs> = {},
): SearchResultCardLayoutInputs => ({
  resultsViewMode: "grid",
  cardWidthPx: 300,
  query: "",
  previewMode: "chunks",
  isLoadingTags: false,
  contentEntitiesById: {},
  referencesByContentEntityId: {},
  tagEntitiesById: {},
  snippetsById: {},
  savingById: {},
  forceExpandedById: {},
  runtimeConfig: {} as SearchResultCardLayoutInputs["runtimeConfig"],
  logger: {
    warn: vi.fn(),
  } as unknown as SearchResultCardLayoutInputs["logger"],
  ...changes,
});

const describeItem = (
  layouts: SearchResultCardLayouts,
  item: SearchResultsListItem,
  inputs: SearchResultCardLayoutInputs,
  heightsByKey: Record<string, MeasuredGridItemHeight> = {},
) => {
  const reader = layouts.read(inputs);
  return {
    key: reader.keyOf(listItem(item)),
    measurementKey: reader.measurementKeyOf(item),
    isExact: reader.isExact(item),
    heightPx: reader.heightOf(listItem(item), {
      heightsByKey,
      layoutKey: LAYOUT_KEY,
    }),
  };
};

beforeAll(async () => {
  await loadGridCardHeightModel();
});

/** The grid key before the list kept it: a merged copy of the whole card, and the fields that name its height. */
function keyFromMergedCopy(
  item: SearchResultEntity & { selectedResultContentId?: string },
  contentEntitiesById: Record<string, ContentEntity>,
): string {
  const hydrated =
    contentEntitiesById[item.id] ??
    (item.selectedResultContentId
      ? contentEntitiesById[item.selectedResultContentId]
      : undefined);
  const merged = {
    ...item,
    ...hydrated,
    ...(hydrated == null
      ? {}
      : {
          isFake: item.isFake,
          fakeType: item.fakeType,
          pendingSearchEntryLoadState: item.pendingSearchEntryLoadState,
          pendingSearchEntryDisplay: item.pendingSearchEntryDisplay,
        }),
  } as Record<string, any>;
  const signature = [
    merged.type,
    merged.isFake === true ? merged.fakeType : "",
    merged.pendingSearchEntryLoadState ?? "",
    merged.pendingSearchEntryDisplay ?? "",
  ];
  if (merged.type === "instagramProfile") {
    signature.push(
      merged.description?.trim() ?? "",
      merged.is_verified === true ? "verified" : "",
      merged.bio_links?.join("\u001f") ?? "",
      merged.follower_count ?? "",
      merged.following_count ?? "",
    );
  }
  if (merged.type === "instagram") {
    signature.push(merged.caption?.trim() ?? "", merged.media?.length ?? 0);
  }
  return `${item.renderKey ?? item.id}:${signature.join("|")}`;
}

describe("the key of a card", () => {
  const plainTypes = [
    "web",
    "pdf",
    "youtube",
    "youtubeShorts",
    "rumble",
    "rumbleChannel",
    "tiktok",
    "image",
    "chatThread",
    "twitter",
    "twitterProfile",
    "youtubeChannel",
    "reddit",
    "subreddit",
    "facebook",
    "linkedin",
    "linkedinProfile",
    "linkedinCompany",
    "substack",
    "substackPublication",
    "chatgpt",
    "claude",
    "book",
    "audiobook",
    "annotation",
    "selector",
  ];
  const instagram = {
    id: "post",
    type: "instagram",
    caption: "  A caption ",
    media: [{}, {}],
  };
  const profile = {
    id: "profile",
    type: "instagramProfile",
    description: " About ",
    is_verified: true,
    bio_links: ["https://a.example", "https://b.example"],
    follower_count: 10,
    following_count: 0,
  };
  const cases: Record<
    string,
    [Record<string, unknown>, Record<string, unknown>?]
  > = {
    ...Object.fromEntries(
      plainTypes.map((type) => [
        type,
        [
          { id: type, type, title: "Old" },
          { id: type, type, title: "New", tag_ids: ["tag"] },
        ],
      ]),
    ),
    "not in the cache": [{ id: "a", type: "web" }],
    "another type in the cache": [
      { id: "a", type: "web" },
      { id: "a", type: "pdf" },
    ],
    "a pending save": [
      {
        id: "a",
        type: "web",
        isFake: true,
        fakeType: "pending-search-entry",
        pendingSearchEntryLoadState: "running",
        pendingSearchEntryDisplay: "placeholder",
      },
    ],
    "a pending save of a cached page": [
      {
        id: "a",
        type: "web",
        isFake: true,
        fakeType: "pending-search-entry",
        pendingSearchEntryLoadState: "error",
        pendingSearchEntryDisplay: "entity",
      },
      { id: "a", type: "instagram", caption: "Cached", isFake: false },
    ],
    "the current page": [
      { id: "a", type: "web", isFake: true, fakeType: "add-current-page" },
    ],
    "a fake type without the fake flag": [
      { id: "a", type: "web", fakeType: "add-everything" },
    ],
    "a selected card": [
      {
        ...instagram,
        id: "row",
        renderKey: "selected:post",
        selectedResultContentId: "post",
      },
      { ...instagram, caption: "Newer caption" },
    ],
    "an Instagram post": [instagram],
    "an Instagram post with a newer caption": [
      instagram,
      { ...instagram, caption: "Newer", media: [] },
    ],
    "an Instagram post whose cached caption is empty": [
      instagram,
      { ...instagram, caption: undefined, media: undefined },
    ],
    "an Instagram post whose cached copy has no caption": [
      instagram,
      { id: "post", type: "instagram" },
    ],
    "an Instagram profile": [profile],
    "an Instagram profile with newer numbers": [
      profile,
      { ...profile, is_verified: false, bio_links: null, follower_count: 11 },
    ],
  };

  it.each(Object.entries(cases))(
    "stays the same: %s",
    (_, [item, hydrated]) => {
      const contentEntitiesById = hydrated
        ? { [String(hydrated.id)]: cached(hydrated) }
        : {};
      const expected = keyFromMergedCopy(card(item), contentEntitiesById);
      const grid = describeItem(
        new SearchResultCardLayouts(),
        card(item),
        inputsWith({ contentEntitiesById }),
      );
      expect(grid.key).toBe(expected);
      expect(grid.measurementKey).toBe(expected);
      const list = describeItem(
        new SearchResultCardLayouts(),
        card(item),
        inputsWith({ contentEntitiesById, resultsViewMode: "list" }),
      );
      expect(list.key).toBe(item.renderKey ?? item.id);
    },
  );
});

describe("a card that did not change", () => {
  /** Counts each read of the entity, also the ones that a copy of it makes. */
  const counted = <Entity extends object>(entity: Entity) => {
    const counter = { reads: 0, entity };
    const count = <Result>(result: Result): Result => {
      counter.reads += 1;
      return result;
    };
    counter.entity = new Proxy(entity, {
      get: (target, field) => count(Reflect.get(target, field)),
      has: (target, field) => count(Reflect.has(target, field)),
      ownKeys: (target) => count(Reflect.ownKeys(target)),
    });
    return counter;
  };

  it("is not read again when other cards, tags or cache entries arrive", () => {
    const layouts = new SearchResultCardLayouts();
    const pages = Array.from({ length: 30 }, (_, index) => {
      const fields = { id: `page-${index}`, type: "web", title: LONG_TEXT };
      return {
        result: counted(card({ ...fields, tag_ids: ["tag"] })),
        cache: counted(cached(fields)),
      };
    });
    const tag = { id: "tag", name: "Reading" };
    const contentEntitiesById = Object.fromEntries(
      pages.map(({ cache }, index) => [`page-${index}`, cache.entity]),
    );
    const list = (
      items: SearchResultEntity[],
      inputs: SearchResultCardLayoutInputs,
    ) => {
      const reader = layouts.read(inputs);
      return layouts.keepItemKeys(
        items.map((item) => reader.keyOf(listItem(item))),
        items.map((item) =>
          reader.heightOf(listItem(item), {
            heightsByKey: {},
            layoutKey: LAYOUT_KEY,
          }),
        ),
        10,
      );
    };
    const items = pages.map(({ result }) => result.entity);
    const before = inputsWith({
      contentEntitiesById,
      tagEntitiesById: { tag } as never,
    });
    const firstKeys = list(items, before);
    const reads = () =>
      pages.reduce(
        (sum, { result, cache }) => sum + result.reads + cache.reads,
        0,
      );
    expect(reads()).toBeGreaterThan(0);
    const readsBefore = reads();

    // A render for a scroll step or a selection brings nothing new.
    expect(list(items, before)).toBe(firstKeys);
    expect(list([...items], { ...before })).toBe(firstKeys);
    // The next page brings a card, its cache entry and its tag.
    const next = card({ id: "next", type: "web", tag_ids: ["new"] });
    const after = inputsWith({
      ...before,
      contentEntitiesById: {
        ...contentEntitiesById,
        next: cached({ ...next }),
      },
      tagEntitiesById: { tag, new: { id: "new", name: "New" } } as never,
      snippetsById: { next: [] },
      savingById: { next: true },
    });
    const nextKeys = list([...items, next], after);
    expect(nextKeys).not.toBe(firstKeys);
    expect(nextKeys(30)).toBe("next:web|||");
    expect(reads()).toBe(readsBefore);
  });
});

describe("a card whose height depends on a changed value", () => {
  const tweet = card({
    id: "tweet",
    type: "twitter",
    text: "Short",
    quote_tweet: "quoted",
    user_id: "me",
  });
  const note = card({
    id: "note",
    type: "annotation",
    user_id: "me",
    text: "A note",
    content: {
      type: "doc",
      content: [
        { type: "paragraph", content: [{ type: "text", text: "A note" }] },
      ],
    },
  });
  const base = inputsWith({ currentUserId: "me" });
  const quote = (text: string) =>
    ({
      quoted: cached({ id: "quoted", type: "twitter", text }),
    }) as Record<string, ContentEntity>;
  const tagged = { tweet: cached({ ...tweet, tag_ids: ["a", "b"] }) };
  const tag = (id: string, name: string) => ({ [id]: { id, name } });

  /** Each step starts from the inputs of the step before it. */
  const steps: Array<
    [string, SearchResultsListItem, Partial<SearchResultCardLayoutInputs>]
  > = [
    [
      "edited text",
      tweet,
      {
        contentEntitiesById: { tweet: cached({ ...tweet, text: LONG_TEXT }) },
      },
    ],
    ["the text is short again", tweet, { contentEntitiesById: {} }],
    [
      "the quoted post arrives late",
      tweet,
      {
        contentEntitiesById: quote("Quoted"),
      },
    ],
    [
      "the quoted post gets longer",
      tweet,
      {
        contentEntitiesById: quote(LONG_TEXT),
      },
    ],
    [
      "tags are added and still load",
      tweet,
      {
        contentEntitiesById: { ...quote("Quoted"), ...tagged },
        isLoadingTags: true,
      },
    ],
    ["the tags are deleted", tweet, { isLoadingTags: false }],
    [
      "a tag name arrives",
      tweet,
      { tagEntitiesById: tag("a", "One") as never },
    ],
    [
      "a tag gets a name of a full row",
      tweet,
      {
        tagEntitiesById: {
          ...tag("a", "One".repeat(12)),
          ...tag("b", "Two".repeat(12)),
        } as never,
      },
    ],
    [
      "the tags are removed",
      tweet,
      {
        contentEntitiesById: quote("Quoted"),
      },
    ],
    ["the card gets narrower", tweet, { cardWidthPx: 120 }],
    ["the card is saved again", tweet, { savingById: { tweet: true } }],
    ["the save ends", tweet, { savingById: {} }],
    [
      "the card is always unfolded",
      tweet,
      {
        forceExpandedById: { tweet: true },
      },
    ],
    ["the card can fold", tweet, { forceExpandedById: {} }],
    [
      "the card gets its own header",
      tweet,
      {
        getResultCardOverrides: () => ({ contentHeader: "Header" }),
      },
    ],
    [
      "the card has no own header",
      tweet,
      {
        getResultCardOverrides: () => undefined,
      },
    ],
    [
      "the search shows matches",
      tweet,
      {
        query: "short",
        snippetsById: { tweet: [LONG_TEXT, LONG_TEXT] as never },
      },
    ],
    [
      "the search shows the original text",
      tweet,
      {
        previewMode: "original-content",
      },
    ],
    ["the list view", tweet, { resultsViewMode: "list" }],
  ];

  it("gets the same layout as a card that was never kept", () => {
    const layouts = new SearchResultCardLayouts();
    let inputs = base;
    let previous = describeItem(layouts, tweet, inputs);
    const unchanged: string[] = [];
    for (const [name, item, changes] of steps) {
      inputs = { ...inputs, ...changes };
      const kept = describeItem(layouts, item, inputs);
      const fresh = describeItem(new SearchResultCardLayouts(), item, inputs);
      expect(kept, name).toEqual(fresh);
      if (JSON.stringify(kept) === JSON.stringify(previous))
        unchanged.push(name);
      previous = kept;
    }
    // Every other step changes the layout. Otherwise it would prove nothing.
    // A quoted post has a box with a fixed height.
    expect(unchanged).toEqual([
      "the quoted post arrives late",
      "the quoted post gets longer",
    ]);
  });

  it("follows the references and the author of a note", () => {
    const layouts = new SearchResultCardLayouts();
    expect(describeItem(layouts, note, base).isExact).toBe(true);
    const linked = {
      ...base,
      referencesByContentEntityId: { note: { contentEntityIds: ["page"] } },
    };
    expect(describeItem(layouts, note, linked).isExact).toBe(false);
    expect(describeItem(layouts, note, base).isExact).toBe(true);
    const foreign = { ...base, currentUserId: "someone-else" };
    expect(describeItem(layouts, note, foreign).isExact).toBe(false);
  });

  it("uses a late measurement for an estimated card only", () => {
    const layouts = new SearchResultCardLayouts();
    const unknown = card({ id: "unknown", type: "unknown-type" });
    const { measurementKey, heightPx } = describeItem(layouts, unknown, base);
    const measured = (layoutKey: string) => ({
      [measurementKey]: { height: 512, layoutKey },
    });
    expect(heightPx).toBe(260);
    expect(
      describeItem(layouts, unknown, base, measured(LAYOUT_KEY)).heightPx,
    ).toBe(512);
    expect(
      describeItem(layouts, unknown, base, measured("another width")).heightPx,
    ).toBe(260);
    const exact = describeItem(layouts, note, base);
    expect(
      describeItem(layouts, note, base, {
        [exact.measurementKey]: { height: 512, layoutKey: LAYOUT_KEY },
      }).heightPx,
    ).toBe(exact.heightPx);
  });
});

describe("the positions of the list", () => {
  it("stay until a key, a height, the gap or the number of items changes", () => {
    const layouts = new SearchResultCardLayouts();
    let sizeReads = 0;
    const optionsFor = (keys: string[], heights: number[], gapPx: number) => ({
      count: keys.length,
      lanes: 2,
      gap: gapPx,
      laneAssignmentMode: "estimate" as const,
      initialRect: { width: 800, height: 600 },
      getScrollElement: () => null,
      scrollToFn: () => undefined,
      observeElementRect: () => undefined,
      observeElementOffset: () => undefined,
      getItemKey: layouts.keepItemKeys(keys, heights, gapPx),
      estimateSize: (index: number) => {
        sizeReads += 1;
        return heights[index] ?? 0;
      },
    });
    const virtualizer = new Virtualizer<HTMLDivElement, HTMLDivElement>(
      optionsFor([], [], 10),
    );
    const show = (keys: string[], heights: number[], gapPx = 10) => {
      sizeReads = 0;
      virtualizer.setOptions(optionsFor(keys, heights, gapPx));
      return { total: virtualizer.getTotalSize(), sizeReads };
    };
    expect(show(["a", "b", "c"], [100, 200, 50])).toEqual({
      total: 200,
      sizeReads: 3,
    });
    expect(show(["a", "b", "c"], [100, 200, 50])).toEqual({
      total: 200,
      sizeReads: 0,
    });
    expect(show(["a", "b", "c"], [100, 200, 150]).total).toBe(260);
    expect(show(["a", "b", "c"], [100, 200, 150], 20).total).toBe(270);
    // A late height of a card on screen, and then an edit of that card.
    virtualizer.resizeItem(2, 300);
    expect(show(["a", "b", "c"], [100, 200, 150], 20).total).toBe(420);
    expect(show(["a", "b", "edited"], [100, 200, 40], 20).total).toBe(200);
    expect(show(["b"], [200], 20).total).toBe(200);
  });
});
