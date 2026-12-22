import { parseHTML } from "linkedom";
import {
  normalizeLegacyReferenceId,
  parseLegacyImageIdentifier,
} from "./legacy-images.ts";

type ProseMirrorNode = Record<string, unknown>;

type LegacyHtmlNode = {
  nodeType: number;
  nodeName: string;
  textContent: string | null;
  childNodes: ArrayLike<LegacyHtmlNode>;
  getAttribute?: (name: string) => string | null;
};

type LegacyHtmlToken =
  { kind: "node"; node: ProseMirrorNode } | { kind: "image"; legacyId: string };

type NormalizedAnnotationContent = {
  content: Record<string, unknown>;
  legacyInlineImageIds: string[];
};

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function normalizeLegacyInlineImageId(candidate: unknown): string | null {
  const raw = normalizeLegacyReferenceId(candidate);
  if (!raw || raw.startsWith("data:") || raw.startsWith("blob:")) {
    return null;
  }

  try {
    const url = new URL(raw);
    const queryId = url.searchParams.get("id");
    if (queryId) {
      return normalizeLegacyInlineImageId(queryId);
    }
    if (!url.pathname.includes("/user_images/")) {
      return null;
    }
    return normalizeLegacyInlineImageId(
      url.pathname.split("/").filter(Boolean).pop(),
    );
  } catch {
    if (raw.includes("/") || raw.includes("\\")) {
      return null;
    }
    const { legacyId } = parseLegacyImageIdentifier(raw);
    return /^[A-Za-z0-9_-]{1,50}$/.test(legacyId) ? legacyId : null;
  }
}

function getLegacyInlineImageIdFromAttrs(
  attrs: Record<string, unknown>,
): string | null {
  const remoteId =
    attrs.remoteid ?? attrs.remoteId ?? attrs.remote_id ?? attrs["data-id"];
  const normalizedRemoteId = normalizeLegacyInlineImageId(remoteId);
  if (normalizedRemoteId) {
    return normalizedRemoteId;
  }

  const src = normalizeLegacyReferenceId(attrs.src);
  if (!src) {
    return null;
  }
  if (/^[A-Za-z0-9_-]{1,50}$/.test(src)) {
    return src;
  }
  return /^https?:\/\//i.test(src) ? normalizeLegacyInlineImageId(src) : null;
}

function getLegacyInlineImageIdFromNode(
  node: Record<string, unknown>,
): string | null {
  if (node.type !== "image") {
    return null;
  }
  const attrs = asRecord(node.attrs);
  return attrs ? getLegacyInlineImageIdFromAttrs(attrs) : null;
}

function createLegacyImageReferenceNode(legacyId: string): ProseMirrorNode {
  return {
    type: "memex-reference",
    attrs: { imageId: legacyId },
  };
}

function liftLegacyImageNodes(
  value: unknown,
  legacyImageIds: Set<string>,
): unknown {
  if (Array.isArray(value)) {
    return value.flatMap((child) => {
      const childRecord = asRecord(child);
      if (
        childRecord?.type === "paragraph" &&
        Array.isArray(childRecord.content)
      ) {
        const blocks: ProseMirrorNode[] = [];
        let inlineContent: unknown[] = [];
        let foundLegacyImage = false;
        const flushInlineContent = () => {
          if (inlineContent.length === 0) {
            return;
          }
          blocks.push({
            ...childRecord,
            content: liftLegacyImageNodes(inlineContent, legacyImageIds),
          });
          inlineContent = [];
        };

        for (const paragraphChild of childRecord.content) {
          const paragraphChildRecord = asRecord(paragraphChild);
          const paragraphImageId = paragraphChildRecord
            ? getLegacyInlineImageIdFromNode(paragraphChildRecord)
            : null;
          if (!paragraphImageId) {
            inlineContent.push(paragraphChild);
            continue;
          }

          foundLegacyImage = true;
          legacyImageIds.add(paragraphImageId);
          flushInlineContent();
          blocks.push(createLegacyImageReferenceNode(paragraphImageId));
        }
        flushInlineContent();
        if (foundLegacyImage) {
          return blocks;
        }
      }
      const legacyId = childRecord
        ? getLegacyInlineImageIdFromNode(childRecord)
        : null;
      if (legacyId) {
        legacyImageIds.add(legacyId);
        return [createLegacyImageReferenceNode(legacyId)];
      }
      return [liftLegacyImageNodes(child, legacyImageIds)];
    });
  }

  const source = asRecord(value);
  if (!source) {
    return value;
  }

  const legacyId = getLegacyInlineImageIdFromNode(source);
  if (legacyId) {
    legacyImageIds.add(legacyId);
    return createLegacyImageReferenceNode(legacyId);
  }

  const output: Record<string, unknown> = { ...source };
  if (Array.isArray(source.content)) {
    output.content = liftLegacyImageNodes(source.content, legacyImageIds);
  }
  return output;
}

function htmlNodeChildren(node: LegacyHtmlNode): LegacyHtmlNode[] {
  return Array.from(node.childNodes ?? []);
}

function getLegacyInlineImageIdFromHtmlNode(
  node: LegacyHtmlNode,
): string | null {
  if (node.nodeName.toLowerCase() !== "img" || !node.getAttribute) {
    return null;
  }
  return getLegacyInlineImageIdFromAttrs({
    remoteid: node.getAttribute("remoteid"),
    remoteId: node.getAttribute("remoteId"),
    remote_id: node.getAttribute("remote_id"),
    src: node.getAttribute("src"),
  });
}

function withHtmlMark(
  node: LegacyHtmlNode,
  marks: Array<Record<string, unknown>>,
): Array<Record<string, unknown>> {
  const tag = node.nodeName.toLowerCase();
  if (tag === "strong" || tag === "b") {
    return [...marks, { type: "bold" }];
  }
  if (tag === "em" || tag === "i") {
    return [...marks, { type: "italic" }];
  }
  if (tag === "s" || tag === "strike" || tag === "del") {
    return [...marks, { type: "strike" }];
  }
  if (tag === "code") {
    return [...marks, { type: "code" }];
  }
  if (tag === "a" && node.getAttribute) {
    const href = node.getAttribute("href");
    if (href) {
      return [...marks, { type: "link", attrs: { href } }];
    }
  }
  return marks;
}

function legacyHtmlInlineTokens(
  nodes: LegacyHtmlNode[],
  legacyImageIds: Set<string>,
  marks: Array<Record<string, unknown>> = [],
): LegacyHtmlToken[] {
  const tokens: LegacyHtmlToken[] = [];
  for (const node of nodes) {
    if (node.nodeType === 3) {
      const text = node.textContent ?? "";
      if (text.length > 0) {
        tokens.push({
          kind: "node",
          node: {
            type: "text",
            text,
            ...(marks.length > 0 ? { marks } : {}),
          },
        });
      }
      continue;
    }

    const legacyId = getLegacyInlineImageIdFromHtmlNode(node);
    if (legacyId) {
      legacyImageIds.add(legacyId);
      tokens.push({ kind: "image", legacyId });
      continue;
    }

    if (node.nodeName.toLowerCase() === "br") {
      tokens.push({ kind: "node", node: { type: "hardBreak" } });
      continue;
    }

    tokens.push(
      ...legacyHtmlInlineTokens(
        htmlNodeChildren(node),
        legacyImageIds,
        withHtmlMark(node, marks),
      ),
    );
  }
  return tokens;
}

function legacyHtmlTokensToBlocks(
  tokens: LegacyHtmlToken[],
  paragraphType: "paragraph" | "heading" = "paragraph",
  paragraphAttrs?: Record<string, unknown>,
): ProseMirrorNode[] {
  const blocks: ProseMirrorNode[] = [];
  let inlineContent: ProseMirrorNode[] = [];
  const flushText = () => {
    if (inlineContent.length === 0) {
      return;
    }
    blocks.push({
      type: paragraphType,
      ...(paragraphAttrs ? { attrs: paragraphAttrs } : {}),
      content: inlineContent,
    });
    inlineContent = [];
  };

  for (const token of tokens) {
    if (token.kind === "image") {
      flushText();
      blocks.push(createLegacyImageReferenceNode(token.legacyId));
    } else {
      inlineContent.push(token.node);
    }
  }
  flushText();
  return blocks;
}

function legacyHtmlNodesToBlocks(
  nodes: LegacyHtmlNode[],
  legacyImageIds: Set<string>,
): ProseMirrorNode[] {
  const blocks: ProseMirrorNode[] = [];
  for (const node of nodes) {
    if (node.nodeType === 3 && !(node.textContent ?? "").trim()) {
      continue;
    }

    const tag = node.nodeName.toLowerCase();
    if (tag === "blockquote") {
      const content = legacyHtmlNodesToBlocks(
        htmlNodeChildren(node),
        legacyImageIds,
      );
      if (content.length > 0) {
        blocks.push({ type: "blockquote", content });
      }
      continue;
    }
    if (tag === "ul" || tag === "ol") {
      const items = htmlNodeChildren(node)
        .filter((child) => child.nodeName.toLowerCase() === "li")
        .map((child) => ({
          type: "listItem",
          content: legacyHtmlNodesToBlocks(
            htmlNodeChildren(child),
            legacyImageIds,
          ),
        }));
      if (items.length > 0) {
        blocks.push({
          type: tag === "ul" ? "bulletList" : "orderedList",
          content: items,
        });
      }
      continue;
    }
    if (tag === "pre") {
      const text = node.textContent ?? "";
      blocks.push({
        type: "codeBlock",
        content: text ? [{ type: "text", text }] : [],
      });
      continue;
    }

    const headingMatch = /^h([1-6])$/.exec(tag);
    const tokens = legacyHtmlInlineTokens(
      htmlNodeChildren(node).length > 0 ? htmlNodeChildren(node) : [node],
      legacyImageIds,
    );
    blocks.push(
      ...legacyHtmlTokensToBlocks(
        tokens,
        headingMatch ? "heading" : "paragraph",
        headingMatch
          ? { level: Math.min(Number(headingMatch[1]), 2) }
          : undefined,
      ),
    );
  }
  return blocks;
}

export function normalizeAnnotationContentForMigration(
  rawContent: unknown,
  legacyComment?: unknown,
): NormalizedAnnotationContent {
  const legacyImageIds = new Set<string>();
  const source = asRecord(rawContent);
  const normalizedLegacyComment =
    typeof legacyComment === "string" && legacyComment.trim() !== ""
      ? legacyComment
      : null;
  const hasLegacyComment = normalizedLegacyComment != null;
  if (
    source &&
    Array.isArray(source.content) &&
    (source.content.length > 0 || !hasLegacyComment)
  ) {
    return {
      content: liftLegacyImageNodes(
        {
          ...source,
          type:
            typeof source.type === "string" && source.type.trim() !== ""
              ? source.type
              : "doc",
        },
        legacyImageIds,
      ) as Record<string, unknown>,
      legacyInlineImageIds: [...legacyImageIds],
    };
  }

  const legacyHtml =
    typeof rawContent === "string" && rawContent.trim() !== ""
      ? rawContent
      : normalizedLegacyComment;
  if (legacyHtml) {
    const { document } = parseHTML(
      `<html><body>${legacyHtml}</body></html>`,
    ) as unknown as { document: { body: LegacyHtmlNode } };
    const blocks = legacyHtmlNodesToBlocks(
      htmlNodeChildren(document.body),
      legacyImageIds,
    );
    return {
      content: { type: "doc", content: blocks },
      legacyInlineImageIds: [...legacyImageIds],
    };
  }

  return {
    content: { type: "doc", content: [] },
    legacyInlineImageIds: [],
  };
}
