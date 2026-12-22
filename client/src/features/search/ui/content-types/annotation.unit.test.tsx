// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { JSONContent } from "@app/common/features/core/types/tiptap-json-content";
import webFixture from "@/features/testing/fixtures/content-types/web.json";
import { lazyMemexStaticContent } from "@/features/core/live/ui/lazy-ui-modules";
import {
  renderMarkup,
  testCardRuntime,
} from "../result-cards/test-render-markup";
import { renderAnnotationResultCardContent } from "./annotation";
import type { ContentTypeRenderParams } from "./render-spec";

const NOTE_ID = "0d0b5c4e-7a41-4c1b-a7ab-2f1f0b9c3c01";
const QUOTE_ID = "a1f8f0a2-52de-4d9b-8f43-6c1a7b0f5e02";

const text = (value: string): JSONContent => ({ type: "text", text: value });
const paragraph = (...content: JSONContent[]): JSONContent => ({
  type: "paragraph",
  content,
});
const quoteReference: JSONContent = {
  type: "memex-reference",
  attrs: { contentId: QUOTE_ID },
};
const lineBreak: JSONContent = { type: "hardBreak" };
/** Five lines of 62 characters, one more than a folded note shows. */
const LONG_TEXT = webFixture.page.innerText.slice(0, 62 * 5);

const quote = {
  id: QUOTE_ID,
  type: "selector",
  selector_type: "text_selector",
  quote: "a device",
};

type StaticContentProps = {
  editorId: string;
  content: unknown;
  highlightQuery?: string;
  referenceResolutionState?: string;
};

const MemexStaticContent = (props: StaticContentProps) => (
  <article
    id={props.editorId}
    data-query={props.highlightQuery}
    data-references={props.referenceResolutionState}
  >
    {JSON.stringify(props.content)}
  </article>
);

beforeEach(() => {
  vi.spyOn(lazyMemexStaticContent, "getLoaded").mockReturnValue({
    MemexStaticContent,
  } as never);
});

const renderNote = ({
  blocks,
  folded = false,
  ...params
}: {
  blocks: JSONContent[];
  folded?: boolean;
} & Partial<ContentTypeRenderParams>) => {
  const spec = renderAnnotationResultCardContent({
    entity: {
      id: NOTE_ID,
      type: "annotation",
      content: { type: "doc", content: blocks },
    },
    props: {},
    query: "memex",
    contentEntitiesById: {},
    referencesByContentEntityId: {},
    ...params,
  } as unknown as ContentTypeRenderParams);
  if (typeof spec.children !== "function") throw new Error("no note body");
  const markup = renderMarkup(
    spec.children({ isPreviewCollapsed: folded } as never),
    testCardRuntime,
  );
  const container = document.createElement("div");
  container.innerHTML = markup;
  const documents = [...container.querySelectorAll("article")].map(
    (article) => JSON.parse(article.textContent ?? "") as JSONContent,
  );
  const blockElements = [
    ...container.querySelectorAll("[data-annotation-preview-block]"),
  ];
  return {
    markup,
    container,
    documents,
    isShrinkable: spec.annotationPreviewShrinkMetadata?.isShrinkable,
    blocks: blockElements.map((element, index) => ({
      kind: element.getAttribute("data-annotation-preview-block"),
      isClamped: element.className !== "min-w-0",
      content: documents[index]?.content,
    })),
  };
};

const docContent = (note: ReturnType<typeof renderNote>) =>
  note.documents[0]?.content;

describe("a note that shows everything", () => {
  it("renders the note body", () => {
    const note = renderNote({ blocks: [paragraph(text("my note"))] });
    expect(note.markup).toMatchInlineSnapshot(`
      "<div data-testid="annotation-preview-body" data-annotation-preview-profile="plain-text" class="min-w-0">
      <div data-annotation-editor-content="true" class="w-full min-w-0 [&amp;_.memex-editor-wrapper,&amp;_.memex-editor-wrapper_.ProseMirror]:min-h-0 [&amp;_.memex-editor-wrapper_.ProseMirror]:px-0 [&amp;_.memex-editor-wrapper_.ProseMirror]:py-0 [&amp;_.memex-editor-wrapper_.ProseMirror_blockquote]:p-3">
      <article id="search-annotation-0d0b5c4e-7a41-4c1b-a7ab-2f1f0b9c3c01" data-query="memex" data-references="settled">{&quot;type&quot;:&quot;doc&quot;,&quot;content&quot;:[{&quot;type&quot;:&quot;paragraph&quot;,&quot;content&quot;:[{&quot;type&quot;:&quot;text&quot;,&quot;text&quot;:&quot;my note&quot;}]}]}</article>
      </div>
      </div>"
    `);
    expect(note.isShrinkable).toBe(false);
  });

  it("has nothing to shrink without content", () => {
    for (const blocks of [[], [paragraph()], [paragraph(text("  "))]])
      expect(renderNote({ blocks }).isShrinkable).toBeUndefined();
    expect(
      renderNote({ blocks: [paragraph(), { type: "image" }] }).isShrinkable,
    ).toBe(false);
  });

  it("turns lines that start with > into quotes", () => {
    const note = renderNote({
      blocks: [
        paragraph(
          text("before"),
          lineBreak,
          text("> one"),
          lineBreak,
          text(">two"),
          text(" > rest"),
          lineBreak,
          text("after"),
        ),
        { type: "heading", content: [text("> kept")] },
      ],
    });
    expect(docContent(note)).toEqual([
      paragraph(text("before")),
      {
        type: "blockquote",
        content: [
          paragraph(text("one")),
          paragraph(text("two"), text(" > rest")),
        ],
      },
      paragraph(text("after")),
      { type: "heading", content: [text("> kept")] },
    ]);
  });

  it("leaves a note without quotes as it is", () => {
    const blocks = [paragraph(text("a > b"), lineBreak, text("c"))];
    expect(docContent(renderNote({ blocks }))).toEqual(blocks);
  });

  it("waits for its references while they load", () => {
    const blocks = [paragraph(quoteReference)];
    const isLoading = (params: Partial<ContentTypeRenderParams>) =>
      renderNote({ blocks, ...params }).markup.includes(
        'data-references="loading"',
      );
    expect(isLoading({ annotationHydrationState: "running" })).toBe(true);
    expect(isLoading({ annotationHydrationState: "success" })).toBe(false);
    expect(
      isLoading({
        annotationHydrationState: "running",
        contentEntitiesById: { [QUOTE_ID]: quote } as never,
      }),
    ).toBe(false);
  });
});

describe("a folded note", () => {
  it("cuts a long text", () => {
    const note = renderNote({
      blocks: [paragraph(text(LONG_TEXT))],
      folded: true,
    });
    expect(note.isShrinkable).toBe(true);
    expect(note.blocks).toEqual([]);
    expect(
      note.container.querySelector("article")?.parentElement?.className,
    ).toMatchInlineSnapshot(
      `"min-w-0 [&_.memex-editor-wrapper_.ProseMirror]:line-clamp-4 [&_.memex-editor-wrapper_.ProseMirror]:mask-b-from-60%"`,
    );
  });

  it("counts the lines of all text blocks and their line breaks", () => {
    const lines = (count: number) =>
      Array.from({ length: count }, (_, index) => paragraph(text(`${index}`)));
    // An empty line stands between two blocks, so two blocks need three lines.
    expect(renderNote({ blocks: lines(2) }).isShrinkable).toBe(false);
    expect(renderNote({ blocks: lines(3) }).isShrinkable).toBe(true);
    const broken = (count: number) =>
      paragraph(
        ...Array.from({ length: count }, (_, index) => [
          text(`${index}`),
          lineBreak,
        ]).flat(),
        text("end"),
      );
    expect(renderNote({ blocks: [broken(3)] }).isShrinkable).toBe(false);
    expect(renderNote({ blocks: [broken(4)] }).isShrinkable).toBe(true);
  });

  it("ignores empty blocks around the text", () => {
    const note = renderNote({
      blocks: [
        paragraph(),
        paragraph(text("a")),
        paragraph(text("b")),
        paragraph(),
      ],
    });
    expect(note.isShrinkable).toBe(false);
  });

  it("shows the highlight and the first text, and hides the rest", () => {
    const note = renderNote({
      blocks: [
        paragraph(),
        paragraph(quoteReference),
        paragraph(text("first")),
        paragraph(text("second")),
        paragraph(),
      ],
      folded: true,
    });
    expect(note.isShrinkable).toBe(true);
    expect(note.blocks).toEqual([
      {
        kind: "selector",
        isClamped: false,
        content: [paragraph(quoteReference)],
      },
      { kind: "text", isClamped: false, content: [paragraph(text("first"))] },
    ]);
  });

  it("splits a block that has a highlight and text", () => {
    const note = renderNote({
      blocks: [
        paragraph(text("intro"), lineBreak, quoteReference),
        paragraph(text("second")),
      ],
      folded: true,
    });
    expect(note.blocks).toEqual([
      {
        kind: "selector",
        isClamped: false,
        content: [paragraph(lineBreak, quoteReference)],
      },
      {
        kind: "text",
        isClamped: false,
        content: [paragraph(text("intro"), lineBreak)],
      },
    ]);
  });

  it("shows two highlights when the note has no text", () => {
    const reference = (blockId: string): JSONContent => ({
      type: "memex-block-reference",
      attrs: { selector_id: blockId },
    });
    const note = renderNote({
      blocks: ["1", "2", "3"].map((id) => paragraph(reference(id))),
      folded: true,
    });
    expect(note.blocks.map(({ content }) => content)).toEqual([
      [paragraph(reference("1"))],
      [paragraph(reference("2"))],
    ]);
  });

  it("cuts a long highlight and a long text on their own", () => {
    const note = renderNote({
      blocks: [paragraph(quoteReference), paragraph(text(LONG_TEXT))],
      contentEntitiesById: {
        [QUOTE_ID]: { ...quote, quote: LONG_TEXT },
      } as never,
      folded: true,
    });
    expect(note.isShrinkable).toBe(true);
    expect(note.blocks.map(({ isClamped }) => isClamped)).toEqual([true, true]);
    const [highlight, noteText] = note.container.querySelectorAll(
      "[data-annotation-preview-block]",
    );
    expect(highlight?.className).not.toBe(noteText?.className);
  });

  it("finds the highlight under each name of its id", () => {
    for (const name of ["contentId", "content_id", "selectorId", "selector_id"])
      expect(
        renderNote({
          blocks: [
            paragraph({
              type: "memex-block-reference",
              attrs: { [name]: QUOTE_ID },
            }),
          ],
          contentEntitiesById: {
            [QUOTE_ID]: { ...quote, quote: LONG_TEXT },
          } as never,
        }).isShrinkable,
      ).toBe(true);
  });

  it("shows a short highlight with a short text in full", () => {
    const blocks = [paragraph(quoteReference), paragraph(text("note"))];
    const note = renderNote({ blocks, folded: true });
    expect(note.isShrinkable).toBe(false);
    expect(note.blocks).toEqual([]);
    expect(docContent(note)).toEqual(blocks);
  });
});
