import type { JSONContent } from "@tiptap/core";
import type { HighlightingTooltipCore } from "./tooltip-core";
import { reportHighlightError } from "./tooltip-error-report";

type FormattedContentContext = Pick<
  HighlightingTooltipCore,
  "deps" | "getInputs" | "getOwnerDocument"
>;

/** The formatted content of the range, as editor JSON. */
export async function captureFormattedHighlight(
  ctx: Pick<HighlightingTooltipCore, "getOwnerDocument">,
  range: Range,
): Promise<JSONContent> {
  const container = ctx.getOwnerDocument().createElement("div");
  container.appendChild(range.cloneContents());
  const html = container.innerHTML;

  const { formattedHighlightHtmlToJson } =
    await import("./formatted-highlight-json");
  return formattedHighlightHtmlToJson(html);
}

/**
 * Makes the links of the content absolute, and gives each image of the content
 * a content id. The images go into the cache and upload in the background.
 */
export async function processFormattedHighlightContent(
  ctx: FormattedContentContext,
  json: JSONContent,
): Promise<void> {
  const resolveUrl = (url: string): string => {
    if (!url || url.startsWith("data:")) {
      return url;
    }
    try {
      return new URL(url, ctx.getOwnerDocument().baseURI).href;
    } catch (e) {
      ctx.deps.services.logger.error("Failed to resolve URL", {
        error: e,
      });
      return url;
    }
  };

  const processNode = async (node: JSONContent) => {
    if (node.attrs) {
      if (node.attrs.src) {
        node.attrs.src = resolveUrl(node.attrs.src);
      }
      if (node.attrs.href) {
        node.attrs.href = resolveUrl(node.attrs.href);
      }
    }

    if (node.marks) {
      for (const mark of node.marks) {
        if (mark.attrs?.href) {
          mark.attrs.href = resolveUrl(mark.attrs.href);
        }
      }
    }

    if (node.type === "image" && node.attrs?.src) {
      const originalUrl = node.attrs.src;
      const imageId =
        await ctx.deps.bgModules.pageInteractions.generateContentId();
      const reportImageError = (error: unknown) => {
        ctx.deps.services.logger.error("Failed to process image in highlight", {
          error,
        });
        reportHighlightError(ctx, {
          error,
          context: "highlighting-tooltip:upload-formatted-image",
          message: "Could not save an image in the highlight.",
        });
      };

      try {
        const { bytesBase64, mimeType } =
          // oxlint-disable-next-line architecture/logic-signal -- Rule W: the image is a step of the user's highlight save, so its fetch runs also after the tooltip closes.
          await ctx.deps.services.contentExtraction.fetchImage(originalUrl);
        // oxlint-disable-next-line architecture/logic-signal -- Rule W: the saved highlight shows this image, so the global cache gets it also after the tooltip closes.
        ctx.deps.globalLogic.addTempImageContentToCache({
          imageId,
          dataUrl: `data:${mimeType};base64,${bytesBase64}`,
        });
        node.attrs.contentId = imageId;

        // Upload in the background so the highlight can finish.
        // oxlint-disable-next-line architecture/logic-signal -- Rule W: the image is a step of the user's highlight save, so its upload runs also after the tooltip closes.
        void ctx.deps.bgModules.imageSupport
          .uploadImage({
            id: imageId,
            bytes: bytesBase64,
            mimeType,
            description: node.attrs.alt ?? "",
            fileName: "highlight-image.png",
            isReference: true,
            originalUrl,
          })
          .then((upload) => {
            if (!upload.success) {
              throw new Error("Could not upload an image in the highlight.");
            }
          })
          .catch(reportImageError);
      } catch (error) {
        reportImageError(error);
      }
    }

    if (node.content) {
      for (const child of node.content) {
        await processNode(child);
      }
    }
  };

  await processNode(json);
}
