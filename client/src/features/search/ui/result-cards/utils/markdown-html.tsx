import { createElement, Fragment, type ReactNode } from "react";
import { cn } from "@/features/core/ui/coss/lib/utils";
import type { TwitterProfileBioLink } from "@app/common/features/page-interactions/types";
import { ResolvedImage } from "@/features/core/live/ui/ui-capabilities";
import { HighlightedText } from "../highlighted-text";
import {
  getMarkdownListClass,
  MARKDOWN_HEADING_CLASS,
  TextLink,
} from "./markdown-elements";

const TWITTER_MENTION_PATTERN =
  /(^|[^/\w])@([A-Za-z0-9_]{1,15})(?![A-Za-z0-9_])/g;

export type MarkdownRenderOptions = {
  query: string;
  urlMappings?: TwitterProfileBioLink[];
  displayLinksWithoutProtocol?: boolean;
  autoLinkTwitterMentions?: boolean;
  hideImages?: boolean;
  roundImages?: boolean;
  renderLatex?: boolean;
  flattenParagraphsForClamp?: boolean;
};

export function resolveMappedUrl(params: {
  href: string;
  urlMappings?: TwitterProfileBioLink[];
}): string {
  const matchingLink = params.urlMappings?.find(
    (mapping) => mapping.short_url === params.href,
  );

  return matchingLink?.expanded_url ?? params.href;
}

function stripUrlProtocol(url: string): string {
  return url.replace(/^https?:\/\//i, "");
}

export function getRenderedLinkLabel(params: {
  resolvedHref: string;
  plainText: string | null;
  children: ReactNode;
}): ReactNode {
  const childText = params.plainText;

  if (childText?.startsWith("@")) {
    return params.children;
  }

  return stripUrlProtocol(params.resolvedHref);
}

export function renderTextFragments(
  text: string,
  options: MarkdownRenderOptions,
  keyPrefix: string,
  allowMentionLinks = options.autoLinkTwitterMentions === true,
): ReactNode[] {
  if (!text) {
    return [];
  }

  if (!allowMentionLinks) {
    return [
      <HighlightedText
        key={keyPrefix}
        text={text}
        query={options.query}
        renderLatex={options.renderLatex}
      />,
    ];
  }

  const nodes: ReactNode[] = [];
  let lastIndex = 0;

  for (const match of text.matchAll(TWITTER_MENTION_PATTERN)) {
    const leadingText = match[1] ?? "";
    const username = match[2];
    const matchIndex = match.index ?? 0;
    const mentionStart = matchIndex + leadingText.length;

    if (matchIndex > lastIndex) {
      nodes.push(
        <HighlightedText
          key={`${keyPrefix}-text-${lastIndex}`}
          text={text.slice(lastIndex, matchIndex)}
          query={options.query}
          renderLatex={options.renderLatex}
        />,
      );
    }

    if (leadingText) {
      nodes.push(
        <HighlightedText
          key={`${keyPrefix}-leading-${mentionStart}`}
          text={leadingText}
          query={options.query}
          renderLatex={options.renderLatex}
        />,
      );
    }

    nodes.push(
      <TextLink
        key={`${keyPrefix}-mention-${mentionStart}`}
        href={`https://x.com/${username}`}
      >
        <HighlightedText
          text={`@${username}`}
          query={options.query}
          renderLatex={options.renderLatex}
        />
      </TextLink>,
    );

    lastIndex = mentionStart + `@${username}`.length;
  }

  if (lastIndex < text.length) {
    nodes.push(
      <HighlightedText
        key={`${keyPrefix}-tail-${lastIndex}`}
        text={text.slice(lastIndex)}
        query={options.query}
        renderLatex={options.renderLatex}
      />,
    );
  }

  return nodes.length > 0
    ? nodes
    : [
        <HighlightedText
          key={keyPrefix}
          text={text}
          query={options.query}
          renderLatex={options.renderLatex}
        />,
      ];
}

export function renderHtmlFragment(
  html: string,
  options: MarkdownRenderOptions,
  keyPrefix: string,
  allowMentionLinks: boolean,
): ReactNode[] {
  if (!html.trim()) {
    return [];
  }

  if (typeof DOMParser === "undefined") {
    return renderTextFragments(html, options, keyPrefix, allowMentionLinks);
  }

  const parsed = new DOMParser().parseFromString(
    `<body>${html}</body>`,
    "text/html",
  );

  return Array.from(parsed.body.childNodes).flatMap((node, index) =>
    renderHtmlNode(node, options, `${keyPrefix}-${index}`, allowMentionLinks),
  );
}

function renderHtmlNode(
  node: ChildNode,
  options: MarkdownRenderOptions,
  key: string,
  allowMentionLinks: boolean,
): ReactNode[] {
  if (node.nodeType === Node.TEXT_NODE) {
    return renderTextFragments(
      node.textContent ?? "",
      options,
      key,
      allowMentionLinks,
    );
  }

  if (!(node instanceof HTMLElement)) {
    return [];
  }

  const tag = node.tagName.toLowerCase();
  const children = Array.from(node.childNodes).flatMap((child, index) =>
    renderHtmlNode(child, options, `${key}-${index}`, allowMentionLinks),
  );

  switch (tag) {
    case "strong":
    case "b":
      return [<strong key={key}>{children}</strong>];

    case "em":
    case "i":
      return [<em key={key}>{children}</em>];

    case "del":
    case "s":
    case "strike":
      return [<del key={key}>{children}</del>];

    case "code":
      return [<code key={key}>{children}</code>];

    case "pre":
      return [
        <pre key={key}>
          <code>{children}</code>
        </pre>,
      ];

    case "br":
      return [<br key={key} />];

    case "p":
      return [<p key={key}>{children}</p>];

    case "blockquote":
      return [<blockquote key={key}>{children}</blockquote>];

    case "ul":
    case "ol":
      return [
        createElement(
          tag,
          { key, className: getMarkdownListClass(tag === "ol") },
          children,
        ),
      ];

    case "h1":
    case "h2":
    case "h3":
    case "h4":
    case "h5":
    case "h6":
      return [
        createElement(
          tag,
          { key, className: MARKDOWN_HEADING_CLASS },
          children,
        ),
      ];

    case "li":
      return [<li key={key}>{children}</li>];

    case "table":
      return [<table key={key}>{children}</table>];

    case "thead":
      return [<thead key={key}>{children}</thead>];

    case "tbody":
      return [<tbody key={key}>{children}</tbody>];

    case "tr":
      return [<tr key={key}>{children}</tr>];

    case "th":
      return [<th key={key}>{children}</th>];

    case "td":
      return [<td key={key}>{children}</td>];

    case "mark":
      return [
        <span className="text-foreground p-0" key={key}>
          {children}
        </span>,
      ];

    case "img":
      if (options.hideImages) {
        return [];
      }
      return [
        <ResolvedImage
          key={key}
          src={node.getAttribute("src") ?? ""}
          alt={node.getAttribute("alt") ?? ""}
          className={cn("max-w-full", options.roundImages && "block")}
        />,
      ];

    case "a": {
      const href = node.getAttribute("href");
      if (!href) {
        return children;
      }

      const resolvedHref = resolveMappedUrl({
        href,
        urlMappings: options.urlMappings,
      });
      const plainText = node.textContent;

      return [
        <TextLink key={key} href={resolvedHref}>
          {options.displayLinksWithoutProtocol
            ? getRenderedLinkLabel({
                resolvedHref,
                plainText,
                children,
              })
            : children}
        </TextLink>,
      ];
    }

    default:
      if (options.hideImages && (tag === "figure" || tag === "picture")) {
        return [];
      }
      return [<Fragment key={key}>{children}</Fragment>];
  }
}
