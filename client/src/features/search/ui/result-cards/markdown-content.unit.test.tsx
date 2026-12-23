// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import type { ComponentProps } from "react";
import { getMarkdownTokens, MarkdownContent } from "./utils";
import { renderMarkup } from "./test-render-markup";

const render = (
  text: string,
  props: Partial<ComponentProps<typeof MarkdownContent>> = {},
) => {
  const markup = renderMarkup(
    <MarkdownContent text={text} query="" {...props} />,
  );
  return markup.slice(markup.indexOf(">") + 1, -"</div>".length).trim();
};

describe("MarkdownContent blocks", () => {
  it("renders headings, quotes, rules and code", () => {
    expect(render("## Trails\n\n> quoted *text*\n\n---\n\n```\na < b\n```"))
      .toMatchInlineSnapshot(`
      "<h2 class="font-semibold">
      <span>Trails</span>
      </h2>
      <blockquote>
      <p>
      <span>quoted </span>
      <em>
      <span>text</span>
      </em>
      </p>
      </blockquote>
      <hr/>
      <pre>
      <code>a &lt; b</code>
      </pre>"
    `);
  });

  it("renders ordered, unordered and nested lists", () => {
    expect(render("3. three\n4. four\n\n- one\n  - nested"))
      .toMatchInlineSnapshot(`
      "<ol class="list-decimal ps-6" start="3">
      <li>
      <span>three</span>
      </li>
      <li>
      <span>four</span>
      </li>
      </ol>
      <ul class="list-disc ps-6">
      <li>
      <span>one</span>
      <ul class="list-disc ps-6">
      <li>
      <span>nested</span>
      </li>
      </ul>
      </li>
      </ul>"
    `);
  });

  it("renders the checkbox of a task", () => {
    const checked = [
      ...render("- [x] done\n- [ ] open").matchAll(/aria-checked="(\w+)"/g),
    ].map((match) => match[1]);
    expect(checked).toEqual(["true", "false"]);
    const loose = render("- [x] done\n\n- [ ] open");
    expect(loose).toContain('aria-checked="true"');
    expect(loose).toContain("<span>done</span>");
  });

  it("renders the paragraphs of a loose list", () => {
    expect(render("- one\n\n  more\n\n- two")).toMatchInlineSnapshot(`
      "<ul class="list-disc ps-6">
      <li>
      <p>
      <span>one</span>
      </p>
      <p>
      <span>more</span>
      </p>
      </li>
      <li>
      <p>
      <span>two</span>
      </p>
      </li>
      </ul>"
    `);
  });

  it("renders a table with its column alignment", () => {
    expect(render("| a | b |\n| :-- | --: |\n| **1** | 2 |"))
      .toMatchInlineSnapshot(`
      "<table>
      <thead>
      <tr>
      <th align="left">
      <span>a</span>
      </th>
      <th align="right">
      <span>b</span>
      </th>
      </tr>
      </thead>
      <tbody>
      <tr>
      <td align="left">
      <strong>
      <span>1</span>
      </strong>
      </td>
      <td align="right">
      <span>2</span>
      </td>
      </tr>
      </tbody>
      </table>"
    `);
  });
});

describe("MarkdownContent inline text", () => {
  it("renders emphasis, code, escapes and line breaks", () => {
    expect(render("**bold** *em* ~~del~~ `code` \\* end  \nnext"))
      .toMatchInlineSnapshot(`
      "<p>
      <strong>
      <span>bold</span>
      </strong>
      <span> </span>
      <em>
      <span>em</span>
      </em>
      <span> </span>
      <del>
      <span>del</span>
      </del>
      <span> </span>
      <code>
      <span>code</span>
      </code>
      <span> </span>
      <span>*</span>
      <span> end</span>
      <br/>
      <span>next</span>
      </p>"
    `);
  });

  it("highlights the query in text and code", () => {
    expect(render("the memex and `memex`", { query: "memex" }))
      .toMatchInlineSnapshot(`
      "<p>
      <span>the </span>
      <span class="text-foreground p-0">memex</span>
      <span> and </span>
      <code>
      <span>
      </span>
      <span class="text-foreground p-0">memex</span>
      <span>
      </span>
      </code>
      </p>"
    `);
  });

  it("shows the mapped address of a short link without its protocol", () => {
    const urlMappings = [
      { short_url: "https://t.co/a", expanded_url: "https://memex.garden/x" },
    ] as ComponentProps<typeof MarkdownContent>["urlMappings"];
    expect(
      render("[site](https://t.co/a) [@memex](https://x.com/memex)", {
        urlMappings,
        displayLinksWithoutProtocol: true,
      }),
    ).toMatchInlineSnapshot(`
      "<p>
      <a href="https://memex.garden/x" target="_blank" rel="noopener noreferrer">memex.garden/x</a>
      <span> </span>
      <a href="https://x.com/memex" target="_blank" rel="noopener noreferrer">
      <span>@memex</span>
      </a>
      </p>"
    `);
    expect(render("[site](https://t.co/a)", { urlMappings }))
      .toMatchInlineSnapshot(`
      "<p>
      <a href="https://memex.garden/x" target="_blank" rel="noopener noreferrer">
      <span>site</span>
      </a>
      </p>"
    `);
  });

  it("links mentions only when asked, and not inside a link", () => {
    const text = "hi @memex, a@b.co [@other](https://memex.garden) (@third)";
    expect(render(text, { autoLinkTwitterMentions: true }))
      .toMatchInlineSnapshot(`
      "<p>
      <span>hi</span>
      <span> </span>
      <a href="https://x.com/memex" target="_blank" rel="noopener noreferrer">
      <span>@memex</span>
      </a>
      <span>, </span>
      <a href="mailto:a@b.co" target="_blank" rel="noopener noreferrer">
      <span>a@b.co</span>
      </a>
      <span> </span>
      <a href="https://memex.garden" target="_blank" rel="noopener noreferrer">
      <span>@other</span>
      </a>
      <span> </span>
      <span>(</span>
      <a href="https://x.com/third" target="_blank" rel="noopener noreferrer">
      <span>@third</span>
      </a>
      <span>)</span>
      </p>"
    `);
    expect(render("hi @memex")).toMatchInlineSnapshot(`
      "<p>
      <span>hi @memex</span>
      </p>"
    `);
  });
});

describe("MarkdownContent HTML", () => {
  it("joins the tokens of an inline element", () => {
    expect(render("a <b>bold `x<y` &amp; <i>it</i></b> tail<br>end"))
      .toMatchInlineSnapshot(`
      "<p>
      <span>a </span>
      <strong>
      <span>bold </span>
      <code>
      <span>x&lt;y</span>
      </code>
      <span> &amp;amp; </span>
      <em>
      <span>it</span>
      </em>
      </strong>
      <span> tail</span>
      <br/>
      <span>end</span>
      </p>"
    `);
  });

  it("renders the known block elements and unwraps the others", () => {
    expect(
      render(
        '<section><h2>H</h2><ul><li>a</li></ul><ol><li>b</li></ol><pre>c</pre><table><thead><tr><th>t</th></tr></thead><tbody><tr><td>d</td></tr></tbody></table><blockquote><p><s>q</s> <mark>m</mark> <code>k</code></p></blockquote><a href="https://memex.garden">l</a><a>no address</a><!-- note --></section>',
      ),
    ).toMatchInlineSnapshot(`
      "<h2 class="font-semibold">
      <span>H</span>
      </h2>
      <ul class="list-disc ps-6">
      <li>
      <span>a</span>
      </li>
      </ul>
      <ol class="list-decimal ps-6">
      <li>
      <span>b</span>
      </li>
      </ol>
      <pre>
      <code>
      <span>c</span>
      </code>
      </pre>
      <table>
      <thead>
      <tr>
      <th>
      <span>t</span>
      </th>
      </tr>
      </thead>
      <tbody>
      <tr>
      <td>
      <span>d</span>
      </td>
      </tr>
      </tbody>
      </table>
      <blockquote>
      <p>
      <del>
      <span>q</span>
      </del>
      <span> </span>
      <span class="text-foreground p-0">
      <span>m</span>
      </span>
      <span> </span>
      <code>
      <span>k</span>
      </code>
      </p>
      </blockquote>
      <a href="https://memex.garden" target="_blank" rel="noopener noreferrer">
      <span>l</span>
      </a>
      <span>no address</span>"
    `);
  });

  it("links mentions and maps links inside HTML", () => {
    expect(
      render('<p>by @memex <a href="https://t.co/a">x</a></p>', {
        autoLinkTwitterMentions: true,
        displayLinksWithoutProtocol: true,
        urlMappings: [
          {
            short_url: "https://t.co/a",
            expanded_url: "https://memex.garden/x",
          },
        ] as ComponentProps<typeof MarkdownContent>["urlMappings"],
      }),
    ).toMatchInlineSnapshot(`
      "<p>
      <span>by</span>
      <span> </span>
      <a href="https://x.com/memex" target="_blank" rel="noopener noreferrer">
      <span>@memex</span>
      </a>
      <span> </span>
      <a href="https://memex.garden/x" target="_blank" rel="noopener noreferrer">memex.garden/x</a>
      </p>"
    `);
  });

  it("keeps a line break inside an inline element", () => {
    expect(render("<b>one  \ntwo</b>")).toBe(
      "<p>\n<strong>\n<span>one</span>\n<br/>\n<span>two</span>\n</strong>\n</p>",
    );
  });
});

describe("MarkdownContent images", () => {
  const image = "![alt](https://memex.garden/a.png)";

  it("renders Markdown and HTML images, rounded when asked", () => {
    expect(
      render(`x ${image} <img src="https://memex.garden/b.png" alt="b">`, {
        roundImages: true,
      }),
    ).toMatchInlineSnapshot(`
      "<p>
      <span>x </span>
      <img data-resolved-image="true" src="https://memex.garden/a.png" class="max-w-full block" alt="alt"/>
      <span> </span>
      <img data-resolved-image="true" src="https://memex.garden/b.png" class="max-w-full block" alt="b"/>
      </p>"
    `);
    expect(render(image)).toMatchInlineSnapshot(`
      "<p>
      <img data-resolved-image="true" src="https://memex.garden/a.png" class="max-w-full" alt="alt"/>
      </p>"
    `);
  });

  it("removes only a leading image that stands alone", () => {
    const hide = { hideLeadingImage: true };
    expect(render(`${image}\n\ntext ${image}`, hide)).toMatchInlineSnapshot(`
      "<p>
      <span>text </span>
      <img data-resolved-image="true" src="https://memex.garden/a.png" class="max-w-full" alt="alt"/>
      </p>"
    `);
    expect(render(`${image} text`, hide)).toContain("a.png");
    expect(
      render('<p><img src="https://memex.garden/b.png"></p>\n\ntext', hide),
    ).not.toContain("b.png");
    expect(
      render('<img src="https://memex.garden/b.png"> tail', hide),
    ).toContain("b.png");
  });

  it("hides every image and its figure", () => {
    expect(
      render(
        `text ${image}\n\n<figure><img src="https://memex.garden/b.png"><figcaption>c</figcaption></figure>\n\n<p>z<img src="https://memex.garden/c.png"></p>`,
        { hideImages: true },
      ),
    ).toMatchInlineSnapshot(`
      "<p>
      <span>text </span>
      </p>
      <span>

      </span>
      <p>
      <span>z</span>
      </p>"
    `);
  });
});

describe("MarkdownContent container", () => {
  it("clamps the lines and keeps the attributes of the caller", () => {
    expect(
      renderMarkup(
        <MarkdownContent
          text={"one\n\ntwo"}
          query=""
          clampLines={3}
          flattenParagraphsForClamp
          containerProps={{ className: "min-w-0", "data-part": "body" }}
        />,
      ),
    ).toMatchInlineSnapshot(`
      "<div class="w-full wrap-anywhere break-words [&amp;_a]:underline [&amp;_a]:underline-offset-4 [&amp;_a:hover]:text-primary line-clamp-(--markdown-lines) max-h-(--markdown-max-height) min-w-0" data-part="body" style="--markdown-lines:3;--markdown-max-height:calc(3 * 1.7em + 0.35em)">
      <span>one</span> <span>two</span> </div>"
    `);
  });

  it("flattens paragraphs only when it clamps", () => {
    expect(render("one\n\ntwo", { flattenParagraphsForClamp: true }))
      .toMatchInlineSnapshot(`
      "<p>
      <span>one</span>
      </p>
      <p>
      <span>two</span>
      </p>"
    `);
  });

  it("turns escaped line breaks into line breaks when it preserves them", () => {
    expect(render("a\\r\\nb\\nc", { preserveLineBreaks: true })).toBe(
      "<p>\n<span>a\nb\nc</span>\n</p>",
    );
    expect(render("a\\nb")).toBe("<p>\n<span>a\\nb</span>\n</p>");
  });

  it("renders nothing for missing text", () => {
    expect(render("", { text: null })).toBe("");
  });
});

describe("getMarkdownTokens", () => {
  it("reuses the tokens of a text until 100 later texts replace them", () => {
    const first = getMarkdownTokens("cached text");
    expect(getMarkdownTokens("cached text")).toBe(first);
    for (let index = 0; index < 100; index += 1)
      getMarkdownTokens(`later text ${index}`);
    const again = getMarkdownTokens("cached text");
    expect(again).not.toBe(first);
    expect(again).toEqual(first);
  });
});
