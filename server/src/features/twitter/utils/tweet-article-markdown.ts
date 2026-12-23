import { getNestedValue, type RawRecord } from "./raw-tweet-record";

function createUtf16RangeConverter(value: string) {
  const utf16Offsets = [0];
  for (const codePoint of value) {
    utf16Offsets.push(utf16Offsets[utf16Offsets.length - 1] + codePoint.length);
  }

  return (offset: number, length: number) => {
    const utf16Offset = utf16Offsets[offset] ?? value.length;
    const utf16End = utf16Offsets[offset + length] ?? value.length;

    return {
      offset: utf16Offset,
      length: utf16End - utf16Offset,
    };
  };
}

export function articleToMarkdown(articleNode: RawRecord): {
  markdown: string;
  title: string;
  images: string[];
} {
  const title = (articleNode.title as string) || "";
  const coverMediaUrl = getNestedValue(articleNode, [
    "cover_media",
    "media_info",
    "original_img_url",
  ]) as string | undefined;

  const contentState = getNestedValue(articleNode, ["content_state"]) as
    RawRecord | undefined;
  if (!contentState) {
    const previewText = articleNode.preview_text as string | undefined;
    let markdown = title ? `# ${title}` : "";
    if (previewText) {
      markdown += markdown ? `\n\n${previewText}` : previewText;
    }
    return {
      markdown: markdown.trim(),
      title,
      images: coverMediaUrl ? [coverMediaUrl] : [],
    };
  }

  const blocks = (contentState.blocks as RawRecord[]) ?? [];
  const entityMap = (contentState.entityMap as Record<string, RawRecord>) ?? {};
  const articleImages: string[] = [];

  if (coverMediaUrl) {
    articleImages.push(coverMediaUrl);
  }

  let markdown = "";

  if (title) {
    markdown += `# ${title}\n\n`;
  }

  if (coverMediaUrl) {
    markdown += `![Cover Image](${coverMediaUrl})\n\n`;
  }

  for (const block of blocks) {
    const type = block.type as string;
    let text = (block.text as string) ?? "";
    const toUtf16Range = createUtf16RangeConverter(text);

    const styles = (block.inlineStyleRanges as RawRecord[]) ?? [];
    const entities = (block.entityRanges as RawRecord[]) ?? [];

    const changes: {
      offset: number;
      length: number;
      prefix: string;
      suffix: string;
    }[] = [];

    for (const style of styles) {
      const styleName = style.style as string;
      let prefix = "";
      let suffix = "";
      if (styleName === "Bold") {
        prefix = "**";
        suffix = "**";
      } else if (styleName === "Italic") {
        prefix = "_";
        suffix = "_";
      }
      if (prefix) {
        changes.push({
          ...toUtf16Range(style.offset as number, style.length as number),
          prefix,
          suffix,
        });
      }
    }

    for (const entityRange of entities) {
      const entity = entityMap[entityRange.key as string];
      if (!entity) {
        continue;
      }

      const entityType = entity.type as string;
      const entityData = entity.data as RawRecord | undefined;
      if (!entityData) {
        continue;
      }

      let prefix = "";
      let suffix = "";

      if (entityType === "LINK") {
        prefix = "[";
        suffix = `](${entityData.url})`;
      } else if (entityType === "IMAGE") {
        const imageUrl = (entityData.url || entityData.src) as string;
        if (imageUrl) {
          prefix = "![";
          suffix = `](${imageUrl})`;
          articleImages.push(imageUrl);
        }
      }

      if (prefix) {
        changes.push({
          ...toUtf16Range(
            entityRange.offset as number,
            entityRange.length as number,
          ),
          prefix,
          suffix,
        });
      }
    }

    changes.sort((a, b) => b.offset - a.offset || b.length - a.length);

    for (const change of changes) {
      const start = change.offset;
      const end = change.offset + change.length;
      text =
        text.slice(0, start) +
        change.prefix +
        text.slice(start, end) +
        change.suffix +
        text.slice(end);
    }

    if (type === "header-one") {
      markdown += `# ${text}\n\n`;
    } else if (type === "header-two") {
      markdown += `## ${text}\n\n`;
    } else if (type === "header-three") {
      markdown += `### ${text}\n\n`;
    } else if (type === "unordered-list-item") {
      markdown += `- ${text}\n`;
    } else if (type === "ordered-list-item") {
      markdown += `1. ${text}\n`;
    } else if (type === "blockquote") {
      markdown += `> ${text}\n\n`;
    } else {
      markdown += `${text}\n\n`;
    }
  }

  return {
    markdown: markdown.trim(),
    title,
    images: articleImages,
  };
}
