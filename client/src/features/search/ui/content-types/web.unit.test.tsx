// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";
import webFixture from "@/features/testing/fixtures/content-types/web.json";
import {
  renderMarkup,
  testCardRuntime,
} from "../result-cards/test-render-markup";
import type {
  ContentTypeRenderParams,
  ContentTypeRenderSpec,
} from "./render-spec";
import { renderWebResultCardContent } from "./web";

const imageSources: (string | undefined)[] = [];
let imageStatus = "ready";
vi.mock("@/features/image-support/ui/use-resolved-image-candidate", () => ({
  useResolvedImageCandidateWithBgModules: (source?: string) => {
    imageSources.push(source);
    return { resolvedSrc: source, status: imageStatus };
  },
}));

const runtimeConfig = {
  isEmulator: false,
  isProduction: true,
  publicOrigin: "https://memex.garden",
  apiBaseUrl: "https://memex.garden/api",
  storageBaseUrl: "https://memex.garden/storage",
  publicImageFunctionBaseUrl: "https://memex.garden/public-image",
  mediaBaseUrl: "https://memex.garden/media",
};

const page = {
  id: "5f0f6a4e-6d0b-4f0e-8a53-0f1d5a2f7c11",
  type: "web",
  url: webFixture.url,
  title: "Memex - Wikipedia",
  description: "A hypothetical electromechanical device.",
  author: " Wikipedia contributors ",
  published_at: Date.UTC(2020, 0, 2, 12),
};

const renderSpec = ({
  entity,
  props,
  ...params
}: {
  entity?: Record<string, unknown>;
  props?: Record<string, unknown>;
} & Omit<Partial<ContentTypeRenderParams>, "entity" | "props"> = {}) =>
  renderWebResultCardContent({
    entity: { ...page, ...entity },
    props: { ...props },
    query: "",
    viewMode: "list",
    uiContext: "search-results",
    snippets: [],
    matchedMediaIndices: new Set(),
    bgModules: testCardRuntime.bgModules,
    runtimeConfig,
    ...params,
  } as unknown as ContentTypeRenderParams);

const renderBody = (
  spec: ContentTypeRenderSpec,
  bodyProps: Record<string, unknown> = {},
) =>
  renderMarkup(
    typeof spec.children === "function"
      ? spec.children(bodyProps as never)
      : spec.children,
  );

beforeEach(() => {
  imageSources.length = 0;
  imageStatus = "ready";
});

/** The part below the title and the metadata line. */
const textSection = (markup: string) =>
  markup.slice(markup.indexOf('<div class="result-card-text-section'));

const snippetTexts = (markup: string) => markup.match(/snippet \w+/g);

describe("a saved page", () => {
  it("shows title, metadata, tags and description in the list", () => {
    const spec = renderSpec({ query: "memex" });
    expect(renderBody(spec, { listMetadataTags: <b>tag</b> }))
      .toMatchInlineSnapshot(`
      "<div data-result-card-mobile-action-target="true" class="flex items-center gap-3 min-w-0 shrink-0 mr-24 mb-1.5">
      <div data-result-card-mobile-action-target="true" class="text-base leading-none font-medium text-foreground whitespace-nowrap overflow-hidden text-ellipsis flex-1 min-w-0">
      <span>
      </span>
      <span class="text-foreground p-0">Memex</span>
      <span> - Wikipedia</span>
      </div>
      </div>
      <div class="flex flex-wrap items-center gap-x-3 gap-y-1 min-w-0 w-full box-border min-h-0 mb-3">
      <div class="flex items-center gap-1.5 min-w-0 max-w-full">
      <span class="inline-flex items-center justify-center w-4.5 h-4.5 shrink-0 overflow-hidden">
      <img src="https://memex.garden/media/images/favicons/en_wikipedia_org" decoding="async" loading="lazy" class="w-4.5 h-4.5 shrink-0 object-contain" style="opacity:1"/>
      </span>
      <span class="inline-flex items-center gap-1.5 min-w-0 text-sm leading-none font-normal text-foreground/70">
      <span class="inline-flex items-center gap-1.5 min-w-0">
      <span class="min-w-0 overflow-hidden text-ellipsis whitespace-nowrap">en.wikipedia.org</span>
      </span>
      <span class="inline-flex items-center gap-1.5 min-w-0">
      <span aria-hidden="true" class="flex-none">·</span>
      <span class="min-w-0 overflow-hidden text-ellipsis whitespace-nowrap">Wikipedia contributors</span>
      </span>
      <span class="inline-flex items-center gap-1.5 min-w-0">
      <span aria-hidden="true" class="flex-none">·</span>
      <span class="min-w-0 overflow-hidden text-ellipsis whitespace-nowrap">Jan 02, 2020</span>
      </span>
      </span>
      </div>
      <div data-testid="list-metadata-tags" class="flex items-center grow basis-48 min-w-0 max-w-max result-card-header-tags [&amp;_[data-result-card-tag-pill=&#x27;true&#x27;]]:items-center **:focus-visible:ring-inset **:focus-visible:ring-offset-0 *:min-w-0 [&amp;_[data-slot=&#x27;group&#x27;]]:max-w-full [&amp;_[data-slot=&#x27;group&#x27;]&gt;button:first-child]:min-w-0 [&amp;_[data-slot=&#x27;group&#x27;]&gt;button:first-child]:shrink [&amp;_[data-slot=&#x27;group&#x27;]&gt;button:first-child]:justify-start [&amp;_[data-slot=&#x27;group&#x27;]&gt;button:first-child]:overflow-x-clip after:w-7.25 after:grow after:basis-0 has-[[aria-label^=&#x27;Remove_&#x27;]]:after:hidden">
      <b>tag</b>
      </div>
      </div>
      <div class="result-card-text-section pt-1">
      <div class="text-base text-muted-foreground wrap-anywhere break-words line-clamp-1 [.result-card-frame[data-result-card-expanded=&#x27;true&#x27;]_&amp;]:line-clamp-none block overflow-visible" data-result-card-description="true">
      <div class="min-w-0" data-testid="shrinkable-text-body">
      <span>A hypothetical electromechanical device.</span>
      </div>
      </div>
      </div>"
    `);
    expect(renderMarkup(spec.media)).toMatchInlineSnapshot(`
      "<div data-testid="web-preview-placeholder" class="f3-ThumbnailContainer overflow-hidden relative w-full aspect-video flex items-center justify-center bg-muted">
      <svg width="32px" class="lucide lucide-globe shrink-0"/>
      </div>"
    `);
    expect(spec).toMatchObject({
      shrinkMode: "text-body",
      preserveTagsWhenShrunk: true,
    });
  });

  it("clamps the description and leaves the tags out of the grid", () => {
    const spec = renderSpec({ viewMode: "grid" });
    expect(spec.media).toBeUndefined();
    const markup = renderBody(spec, {
      listMetadataTags: <b>tag</b>,
      isTextBodyClamped: true,
      collapsedTextLines: 4,
    });
    expect(markup).not.toContain("<b>tag</b>");
    expect(textSection(markup)).toMatchInlineSnapshot(`
      "<div class="result-card-text-section pt-1">
      <div class="text-base text-muted-foreground wrap-anywhere break-words block overflow-visible" data-result-card-description="true">
      <div class="min-w-0 line-clamp-(--shrinkable-text-body-10) max-h-(--shrinkable-text-max-height) text-ellipsis" style="--shrinkable-text-body-10:4;--shrinkable-text-max-height:calc(4 * 1.7em + 0.35em)" data-testid="shrinkable-text-body" data-is-clamped="true" data-line-clamp="4">
      <span>A hypothetical electromechanical device.</span>
      </div>
      </div>
      </div>"
    `);
  });

  it("shows only the title and host of a page without other data", () => {
    const spec = renderSpec({
      viewMode: "grid",
      entity: {
        title: undefined,
        description: undefined,
        author: " ",
        published_at: undefined,
      },
    });
    expect(renderBody(spec)).toMatchInlineSnapshot(`
      "<div data-result-card-mobile-action-target="true" class="flex items-center gap-3 min-w-0 shrink-0 mb-2">
      <div data-result-card-mobile-action-target="true" class="text-base leading-none font-medium text-foreground whitespace-nowrap overflow-hidden text-ellipsis flex-1 min-w-0">
      <span>https://en.wikipedia.org/wiki/Memex</span>
      </div>
      </div>
      <div class="flex flex-wrap items-center gap-x-3 gap-y-1 min-w-0 w-full box-border min-h-0">
      <div class="flex items-center gap-1.5 min-w-0 max-w-full">
      <span class="inline-flex items-center justify-center w-4.5 h-4.5 shrink-0 overflow-hidden">
      <img src="https://memex.garden/media/images/favicons/en_wikipedia_org" decoding="async" loading="lazy" class="w-4.5 h-4.5 shrink-0 object-contain" style="opacity:1"/>
      </span>
      <span class="inline-flex items-center gap-1.5 min-w-0 text-sm leading-none font-normal text-foreground/70">
      <span class="inline-flex items-center gap-1.5 min-w-0">
      <span class="min-w-0 overflow-hidden text-ellipsis whitespace-nowrap">en.wikipedia.org</span>
      </span>
      </span>
      </div>
      </div>
      <div class="result-card-text-section">
      </div>"
    `);
  });

  it("shows a globe while its icons load", () => {
    imageStatus = "loading";
    const spec = renderSpec({
      entity: { favicon_url: "https://memex.garden/favicon.ico" },
    });
    expect(renderBody(spec).match(/<svg.*>/g)).toEqual([
      '<svg width="18px" class="lucide lucide-globe shrink-0 text-muted-foreground"/>',
    ]);
    expect(renderMarkup(spec.media)).toContain('<svg width="32px"');
  });

  it("loads the stored copy of the preview image", () => {
    const spec = renderSpec({
      entity: { image_url: " https://memex.garden/preview.png " },
      matchedMediaIndices: new Set([0]),
    });
    expect(renderMarkup(spec.media)).toMatchInlineSnapshot(`
      "<div class="f3-ThumbnailContainer f3-ThumbnailContainer overflow-hidden relative h-(--thumbnail-container-20) items-center justify-center w-full aspect-video block bg-card" data-media-match="true">
      <div class="absolute top-1/2 left-1/2 -translate-1/2">
      <svg width="24" class="lucide lucide-loader-circle lucide-loader-2 animate-spin size-6"/>
      </div>
      </div>"
    `);
    expect(imageSources).toMatchInlineSnapshot(`
      [
        "https://memex.garden/media/images/global/5f0f6a4e-6d0b-4f0e-8a53-0f1d5a2f7c11",
      ]
    `);
    expect(spec.collapsedTextLines).toBe(2);
  });

  it("uses its own icon in the placeholder when it has one", () => {
    const { media } = renderSpec({
      entity: { favicon_url: "https://memex.garden/favicon.ico" },
    });
    expect(renderMarkup(media)).toMatchInlineSnapshot(`
      "<div data-testid="web-preview-placeholder" class="f3-ThumbnailContainer overflow-hidden relative w-full aspect-video flex items-center justify-center bg-muted">
      <img src="https://memex.garden/media/images/favicons/en_wikipedia_org" decoding="async" loading="lazy" class="w-8 h-8" style="opacity:1"/>
      </div>"
    `);
  });
});

describe("the matches of a page", () => {
  const chunk = (id: string, type = "text_chunk", metadata = {}) => ({
    id,
    type,
    text: `snippet ${id}`,
    metadata,
  });

  it("shows three snippets in place of the description", () => {
    const markup = renderBody(
      renderSpec({
        snippets: ["snippet a", "snippet b", "snippet c", "snippet d"],
      }),
      { isCompact: true, isTextBodyClamped: true, collapsedTextLines: 2 },
    );
    expect(snippetTexts(markup)).toEqual([
      "snippet a",
      "snippet b",
      "snippet c",
    ]);
    expect(textSection(markup)).toMatchInlineSnapshot(`
      "<div class="result-card-text-section pt-1">
      <div class="min-w-0 line-clamp-(--shrinkable-text-body-10) max-h-(--shrinkable-text-max-height) text-ellipsis" style="--shrinkable-text-body-10:2;--shrinkable-text-max-height:calc(2 * 1.7em + 0.35em)" data-testid="shrinkable-text-body" data-is-clamped="true" data-line-clamp="2">
      <div data-match-snippet-preview="true" class="text-base text-muted-foreground block relative py-2 px-3 bg-card wrap-anywhere break-words not-last:mb-3 max-h-50 overflow-hidden">
      <span class="whitespace-pre-line wrap-anywhere break-words">
      <span>snippet a</span>
      </span>
      </div>
      <div class="text-base text-muted-foreground block relative py-2 px-3 bg-card wrap-anywhere break-words not-last:mb-3">
      <span class="whitespace-pre-line wrap-anywhere break-words">
      <span>snippet b</span>
      </span>
      </div>
      <div class="text-base text-muted-foreground block relative py-2 px-3 bg-card wrap-anywhere break-words not-last:mb-3">
      <span class="whitespace-pre-line wrap-anywhere break-words">
      <span>snippet c</span>
      </span>
      </div>
      </div>
      </div>"
    `);
  });

  it("takes snippets from the matched chunks when it gets none", () => {
    const markup = renderBody(
      renderSpec({
        previewChunkMatches: [
          { matchedSourceContentId: "b", chunks: [chunk("a"), chunk("b")] },
        ] as never,
      }),
    );
    expect(snippetTexts(markup)).toEqual(["snippet b", "snippet a"]);
  });

  it("adds the time of the chunk that has the same text", () => {
    const markup = renderBody(
      renderSpec({
        snippets: ["snippet a", "snippet b"],
        previewChunkMatches: [
          {
            matchedSourceContentId: "b",
            chunks: [chunk("b", "transcript_chunk", { start_time: 3661 })],
          },
        ] as never,
      }),
    );
    expect(snippetTexts(markup)).toEqual(["snippet a", "snippet b"]);
    expect(markup.indexOf("1:01:01")).toBeGreaterThan(
      markup.indexOf("snippet a"),
    );
    expect(markup.indexOf("1:01:01")).toBeLessThan(markup.indexOf("snippet b"));
  });
});

describe("a page that is still importing", () => {
  it("shows skeletons for what has not arrived", () => {
    const spec = renderSpec({
      isStreamingImport: true,
      entity: { title: webFixture.url, description: "" },
    });
    expect(renderBody(spec).match(/data-testid="[^"]+"|Memex/g))
      .toMatchInlineSnapshot(`
      [
        "data-testid="pending-import-title-skeleton"",
        "data-testid="pending-import-favicon-skeleton"",
        "data-testid="pending-import-skeleton-line"",
      ]
    `);
    expect(renderMarkup(spec.media)).toContain("pending-import-media-skeleton");
    expect(spec.collapsedTextLines).toBe(2);
  });

  it("shows what has arrived", () => {
    const markup = renderBody(
      renderSpec({
        isStreamingImport: true,
        entity: { favicon_url: "https://memex.garden/favicon.ico" },
      }),
    );
    expect(markup).not.toContain("skeleton");
    expect(markup).toContain(page.title);
    expect(markup).toContain(page.description);
  });
});

describe("the options of a prompt", () => {
  it("offers the current page", () => {
    expect(renderBody(renderSpec({ entity: { fakeType: "add-current-page" } })))
      .toMatchInlineSnapshot(`
      "<div data-result-card-mobile-action-target="true" class="flex items-center gap-3 min-w-0 shrink-0 mr-24">
      <img src="https://memex.garden/media/images/favicons/en_wikipedia_org" decoding="async" loading="lazy" class="w-4 h-4" style="opacity:1"/>
      <div class="flex flex-1 flex-col gap-1.5 min-w-0">
      <div data-result-card-mobile-action-target="true" class="text-base text-foreground whitespace-nowrap overflow-hidden text-ellipsis flex-1 min-w-0">Current Page</div>
      <div class="block overflow-visible wrap-anywhere break-words text-muted-foreground text-sm" data-result-card-description="true">
      <span>Memex - Wikipedia</span>
      </div>
      </div>
      </div>"
    `);
  });

  it("offers the library", () => {
    const markup = renderBody(
      renderSpec({ entity: { fakeType: "add-everything" } }),
    );
    expect(markup).toContain("Include my Library");
    expect(markup).toContain("Finds relevant content for your prompt");
  });

  it("offers nothing outside the search results", () => {
    for (const fakeType of ["add-current-page", "add-everything"])
      expect(
        renderBody(renderSpec({ uiContext: "notes", entity: { fakeType } })),
      ).toBe("");
  });

  it("shows the page that is open", () => {
    expect(renderBody(renderSpec({ props: { isCurrentPage: true } })))
      .toMatchInlineSnapshot(`
      "<div data-result-card-mobile-action-target="true" class="flex items-center gap-3 min-w-0 shrink-0 mr-24 pb-1.5">
      <div data-result-card-mobile-action-target="true" class="text-base text-foreground whitespace-nowrap overflow-hidden text-ellipsis flex-1 min-w-0">
      <span>Memex - Wikipedia</span>
      </div>
      </div>
      <div class="flex flex-wrap items-center gap-x-3 gap-y-1 min-w-0 w-full box-border min-h-0 mb-3">
      <div class="flex items-center gap-1.5 min-w-0 max-w-full">
      <span class="inline-flex items-center justify-center w-4.5 h-4.5 shrink-0 overflow-hidden">
      <img src="https://memex.garden/media/images/favicons/en_wikipedia_org" decoding="async" loading="lazy" class="w-4.5 h-4.5 shrink-0 object-contain" style="opacity:1"/>
      </span>
      <span class="inline-flex items-center gap-1.5 min-w-0 text-sm leading-none font-normal text-foreground/70">
      <span class="inline-flex items-center gap-1.5 min-w-0">
      <span class="min-w-0 overflow-hidden text-ellipsis whitespace-nowrap">en.wikipedia.org</span>
      </span>
      <span class="inline-flex items-center gap-1.5 min-w-0">
      <span aria-hidden="true" class="flex-none">·</span>
      <span class="min-w-0 overflow-hidden text-ellipsis whitespace-nowrap">Wikipedia contributors</span>
      </span>
      <span class="inline-flex items-center gap-1.5 min-w-0">
      <span aria-hidden="true" class="flex-none">·</span>
      <span class="min-w-0 overflow-hidden text-ellipsis whitespace-nowrap">Jan 02, 2020</span>
      </span>
      </span>
      </div>
      </div>
      <div class="result-card-text-section">
      <div class="text-base text-muted-foreground block overflow-visible wrap-anywhere break-words" data-result-card-description="true">
      <span>A hypothetical electromechanical device.</span>
      </div>
      </div>"
    `);
  });
});
