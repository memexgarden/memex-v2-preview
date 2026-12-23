import "@/features/core/ui/components/result-card-frame/result-card-content.css";
import { Checkbox } from "@/features/core/ui/coss/checkbox";
import { cn } from "@/features/core/ui/coss/lib/utils";
import {
  createElement,
  forwardRef,
  Fragment,
  type CSSProperties,
  type HTMLAttributes,
  type JSX,
  type ReactNode,
} from "react";
import { marked, type Token, type Tokens } from "marked";
import type { TwitterProfileBioLink } from "@app/common/features/page-interactions/types";

import { ResolvedImage } from "@/features/core/live/ui/ui-capabilities";
import { HighlightedText } from "./highlighted-text";
import {
  getMarkdownListClass,
  INLINE_TEXT_LINKS_CLASS,
  MARKDOWN_HEADING_CLASS,
  TextLink,
} from "./utils/markdown-elements";
import {
  getRenderedLinkLabel,
  renderHtmlFragment,
  renderTextFragments,
  resolveMappedUrl,
  type MarkdownRenderOptions,
} from "./utils/markdown-html";
import {
  collectInlineHtmlFragment,
  getInlineTokenText,
  getTokenChildren,
  removeLeadingImageToken,
} from "./utils/markdown-tokens";

export { HighlightedText };

const markdownTokenCache = new Map<string, Token[]>();

const trimCache = <T,>(cache: Map<string, T>, maxSize: number) => {
  if (cache.size <= maxSize) {
    return;
  }

  const oldestKey = cache.keys().next().value;
  if (oldestKey != null) {
    cache.delete(oldestKey);
  }
};
export const getMarkdownTokens = (text: string): Token[] => {
  const cachedTokens = markdownTokenCache.get(text);
  if (cachedTokens) {
    return cachedTokens;
  }

  const tokens = marked.lexer(text, {
    gfm: true,
  });
  markdownTokenCache.set(text, tokens);
  trimCache(markdownTokenCache, 100);
  return tokens;
};
type MarkdownContentProps = {
  text?: string | null;
  query: string;
  preserveLineBreaks?: boolean;
  urlMappings?: TwitterProfileBioLink[];
  displayLinksWithoutProtocol?: boolean;
  autoLinkTwitterMentions?: boolean;
  compactH1?: boolean;
  hideLeadingImage?: boolean;
  hideImages?: boolean;
  roundImages?: boolean;
  clampLines?: number;
  flattenParagraphsForClamp?: boolean;
  containerProps?: HTMLAttributes<HTMLDivElement> &
    Record<`data-${string}`, string | undefined>;
};

export const MarkdownContent = forwardRef<HTMLDivElement, MarkdownContentProps>(
  (
    {
      text,
      query,
      preserveLineBreaks = false,
      urlMappings,
      displayLinksWithoutProtocol = false,
      autoLinkTwitterMentions = false,
      compactH1 = false,
      hideLeadingImage = false,
      hideImages = false,
      roundImages = false,
      clampLines,
      flattenParagraphsForClamp = false,
      containerProps,
    },
    ref,
  ) => {
    const safeText = typeof text === "string" ? text : "";
    const normalizedText = preserveLineBreaks
      ? safeText.replace(/\\r\\n/g, "\n").replace(/\\n/g, "\n")
      : safeText;
    const tokens = getMarkdownTokens(normalizedText);
    const visibleTokens =
      hideLeadingImage || hideImages ? removeLeadingImageToken(tokens) : tokens;

    return (
      <div
        {...containerProps}
        ref={ref}
        className={cn(
          "w-full wrap-anywhere break-words",
          INLINE_TEXT_LINKS_CLASS,
          preserveLineBreaks && "whitespace-pre-line",
          clampLines != null &&
            "line-clamp-(--markdown-lines) max-h-(--markdown-max-height)",
          containerProps?.className,
        )}
        style={
          {
            "--markdown-lines": clampLines,
            "--markdown-max-height":
              clampLines != null
                ? `calc(${clampLines} * 1.7em + 0.35em)`
                : undefined,
            ...containerProps?.style,
          } as CSSProperties
        }
      >
        {renderMarkdownTokens(visibleTokens, {
          query,
          urlMappings,
          displayLinksWithoutProtocol,
          autoLinkTwitterMentions,
          hideImages,
          roundImages,
          flattenParagraphsForClamp:
            flattenParagraphsForClamp && clampLines != null,
        })}
      </div>
    );
  },
);

MarkdownContent.displayName = "MarkdownContent";

function renderMarkdownTokens(
  tokens: Token[],
  options: MarkdownRenderOptions,
  keyPrefix = "markdown",
): ReactNode[] {
  const nodes: ReactNode[] = [];

  for (let index = 0; index < tokens.length; index += 1) {
    nodes.push(
      ...renderBlockToken(tokens[index], options, `${keyPrefix}-${index}`),
    );
  }

  return nodes;
}
function renderBlockToken(
  token: Token,
  options: MarkdownRenderOptions,
  key: string,
): ReactNode[] {
  switch (token.type) {
    case "space":
      return [];

    case "paragraph":
      const paragraphChildren = renderInlineTokens(
        getTokenChildren(token),
        options,
        `${key}-inline`,
      );

      if (options.flattenParagraphsForClamp) {
        return paragraphChildren.length > 0
          ? [
              <Fragment key={key}>
                {paragraphChildren}
                {` `}
              </Fragment>,
            ]
          : [];
      }

      return paragraphChildren.length > 0
        ? [<p key={key}>{paragraphChildren}</p>]
        : [];

    case "heading": {
      const headingTag =
        `h${Math.min(Math.max(token.depth, 1), 6)}` as keyof JSX.IntrinsicElements;

      return [
        createElement(
          headingTag,
          { key, className: MARKDOWN_HEADING_CLASS },
          renderInlineTokens(getTokenChildren(token), options, `${key}-inline`),
        ),
      ];
    }

    case "blockquote":
      return [
        <blockquote key={key}>
          {renderMarkdownTokens(
            getTokenChildren(token),
            options,
            `${key}-quote`,
          )}
        </blockquote>,
      ];

    case "list": {
      const ListTag = token.ordered ? "ol" : "ul";

      return [
        <ListTag
          key={key}
          className={getMarkdownListClass(token.ordered)}
          {...(token.ordered &&
          typeof token.start === "number" &&
          token.start > 1
            ? { start: token.start }
            : {})}
        >
          {token.items.map((item: Tokens.ListItem, index: number) => (
            <li key={`${key}-item-${index}`}>
              {renderListItemTokens(
                item.tokens,
                options,
                `${key}-item-${index}`,
              )}
            </li>
          ))}
        </ListTag>,
      ];
    }

    case "code":
      return [
        <pre key={key}>
          <code>{token.text}</code>
        </pre>,
      ];

    case "table":
      return [
        <table key={key}>
          <thead>
            <tr>
              {token.header.map((cell: Tokens.TableCell, index: number) => (
                <th
                  key={`${key}-head-${index}`}
                  {...(cell.align != null ? { align: cell.align } : {})}
                >
                  {renderInlineTokens(
                    cell.tokens,
                    options,
                    `${key}-head-${index}-inline`,
                  )}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {token.rows.map((row: Tokens.TableCell[], rowIndex: number) => (
              <tr key={`${key}-row-${rowIndex}`}>
                {row.map((cell: Tokens.TableCell, cellIndex: number) => (
                  <td
                    key={`${key}-row-${rowIndex}-cell-${cellIndex}`}
                    {...(cell.align != null ? { align: cell.align } : {})}
                  >
                    {renderInlineTokens(
                      cell.tokens,
                      options,
                      `${key}-row-${rowIndex}-cell-${cellIndex}-inline`,
                    )}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>,
      ];

    case "hr":
      return [<hr key={key} />];

    case "html":
      return renderHtmlFragment(
        token.text,
        options,
        key,
        options.autoLinkTwitterMentions === true,
      );

    default: {
      if ("tokens" in token && Array.isArray(token.tokens)) {
        return [
          <p key={key}>
            {renderInlineTokens(
              getTokenChildren(token),
              options,
              `${key}-inline`,
            )}
          </p>,
        ];
      }

      if ("text" in token && typeof token.text === "string") {
        return [
          <p key={key}>{renderTextFragments(token.text, options, key)}</p>,
        ];
      }

      return [];
    }
  }
}

function renderListItemTokens(
  tokens: Token[],
  options: MarkdownRenderOptions,
  keyPrefix: string,
): ReactNode[] {
  const nodes: ReactNode[] = [];

  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index];
    const key = `${keyPrefix}-${index}`;

    switch (token.type) {
      case "checkbox":
        return [
          <Checkbox
            key={key}
            onCheckedChange={() => undefined}
            checked={token.checked}
            disabled
          />,
        ];

      case "text":
        nodes.push(
          ...(Array.isArray(token.tokens)
            ? renderInlineTokens(token.tokens, options, key)
            : renderTextFragments(token.text, options, key)),
        );
        continue;

      case "paragraph":
        const paragraphChildren = renderInlineTokens(
          getTokenChildren(token),
          options,
          `${key}-inline`,
        );
        if (paragraphChildren.length > 0) {
          nodes.push(<p key={key}>{paragraphChildren}</p>);
        }
        continue;

      default:
        nodes.push(...renderBlockToken(token, options, key));
        continue;
    }
  }

  return nodes;
}

function renderInlineTokens(
  tokens: Token[],
  options: MarkdownRenderOptions,
  keyPrefix: string,
  allowMentionLinks = options.autoLinkTwitterMentions === true,
): ReactNode[] {
  const nodes: ReactNode[] = [];

  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index];
    const key = `${keyPrefix}-${index}`;

    if (token.type === "html") {
      const mergedHtml = collectInlineHtmlFragment(tokens, index);

      if (mergedHtml != null) {
        nodes.push(
          ...renderHtmlFragment(
            mergedHtml.html,
            options,
            key,
            allowMentionLinks,
          ),
        );
        index = mergedHtml.endIndex;
        continue;
      }
    }

    switch (token.type) {
      case "text":
        nodes.push(
          ...(Array.isArray(token.tokens) && token.tokens.length > 0
            ? renderInlineTokens(token.tokens, options, key, allowMentionLinks)
            : renderTextFragments(token.text, options, key, allowMentionLinks)),
        );
        continue;

      case "escape":
        nodes.push(
          ...renderTextFragments(token.text, options, key, allowMentionLinks),
        );
        continue;

      case "strong":
        nodes.push(
          <strong key={key}>
            {renderInlineTokens(
              getTokenChildren(token),
              options,
              `${key}-strong`,
              allowMentionLinks,
            )}
          </strong>,
        );
        continue;

      case "em":
        nodes.push(
          <em key={key}>
            {renderInlineTokens(
              getTokenChildren(token),
              options,
              `${key}-em`,
              allowMentionLinks,
            )}
          </em>,
        );
        continue;

      case "del":
        nodes.push(
          <del key={key}>
            {renderInlineTokens(
              getTokenChildren(token),
              options,
              `${key}-del`,
              allowMentionLinks,
            )}
          </del>,
        );
        continue;

      case "codespan":
        nodes.push(
          <code key={key}>
            <HighlightedText text={token.text} query={options.query} />
          </code>,
        );
        continue;

      case "br":
        nodes.push(<br key={key} />);
        continue;

      case "link": {
        const resolvedHref = resolveMappedUrl({
          href: token.href,
          urlMappings: options.urlMappings,
        });

        const children = renderInlineTokens(
          getTokenChildren(token),
          options,
          `${key}-link`,
          false,
        );
        const plainText = getInlineTokenText(getTokenChildren(token));

        nodes.push(
          <TextLink key={key} href={resolvedHref}>
            {options.displayLinksWithoutProtocol
              ? getRenderedLinkLabel({
                  resolvedHref,
                  plainText,
                  children,
                })
              : children}
          </TextLink>,
        );
        continue;
      }

      case "image":
        if (options.hideImages) {
          continue;
        }
        nodes.push(
          <ResolvedImage
            key={key}
            src={token.href}
            alt={token.text}
            className={cn("max-w-full", options.roundImages && "block")}
          />,
        );
        continue;

      case "checkbox":
        nodes.push(
          <Checkbox
            key={key}
            onCheckedChange={() => undefined}
            checked={token.checked}
            disabled
          />,
        );
        continue;

      case "html":
        nodes.push(
          ...renderHtmlFragment(token.text, options, key, allowMentionLinks),
        );
        continue;

      default: {
        if ("tokens" in token && Array.isArray(token.tokens)) {
          nodes.push(
            ...renderInlineTokens(
              token.tokens,
              options,
              key,
              allowMentionLinks,
            ),
          );
          continue;
        }

        if ("text" in token && typeof token.text === "string") {
          nodes.push(
            ...renderTextFragments(token.text, options, key, allowMentionLinks),
          );
          continue;
        }

        continue;
      }
    }
  }

  return nodes;
}
