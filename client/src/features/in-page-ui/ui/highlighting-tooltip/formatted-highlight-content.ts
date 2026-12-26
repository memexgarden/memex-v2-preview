import { Cause, Effect } from "effect";
import type { JSONContent } from "@tiptap/core";
import type { HighlightingTooltipCore } from "./tooltip-core";
import { reportHighlightError } from "./tooltip-error-report";

type FormattedContentContext = Pick<
  HighlightingTooltipCore,
  "deps" | "getInputs" | "getOwnerDocument"
> & {
  /** The account that made the highlight. */
  userId: string | undefined;
  isSameAccount: () => boolean;
};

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

function resolveContentUrl(ctx: FormattedContentContext, url: string): string {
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
}

function reportImageError(ctx: FormattedContentContext, error: unknown): void {
  ctx.deps.services.logger.error("Failed to process image in highlight", {
    error,
  });
  const context = "highlighting-tooltip:upload-formatted-image";
  if (!ctx.isSameAccount()) {
    ctx.deps.bgModules.errorHandling.events.emitDetached({
      type: "captureError",
      error,
      options: { context, errorClass: "red" },
    });
    return;
  }
  reportHighlightError(ctx, {
    error,
    context,
    message: "Could not save an image in the highlight.",
  });
}

function uploadHighlightImage(
  ctx: FormattedContentContext,
  image: Parameters<
    FormattedContentContext["deps"]["bgModules"]["imageSupport"]["uploadImage"]
  >[0],
): Effect.Effect<void> {
  return Effect.uninterruptible(
    Effect.gen(function* () {
      const upload = yield* Effect.tryPromise({
        try: () => ctx.deps.bgModules.imageSupport.uploadImage(image),
        catch: (error) => error,
      });
      if (!upload.success) {
        yield* Effect.fail(
          new Error("Could not upload an image in the highlight."),
        );
      }
    }).pipe(
      Effect.catchCause((cause) =>
        Effect.sync(() => reportImageError(ctx, Cause.squash(cause))),
      ),
    ),
  );
}

function storeHighlightImage(
  ctx: FormattedContentContext,
  {
    attrs,
    imageId,
  }: { attrs: NonNullable<JSONContent["attrs"]>; imageId: string },
): Effect.Effect<void> {
  const originalUrl: string = attrs.src;
  return Effect.uninterruptible(
    Effect.gen(function* () {
      const { bytesBase64, mimeType } =
        yield* ctx.deps.services.contentExtraction.fetchImage(originalUrl);
      if (!ctx.isSameAccount()) return;
      yield* Effect.tryPromise({
        try: async () =>
          ctx.deps.globalLogic.addTempImageContentToCache({
            imageId,
            dataUrl: `data:${mimeType};base64,${bytesBase64}`,
          }),
        catch: (error) => error,
      });
      attrs.contentId = imageId;

      // Upload in the background so the highlight can finish.
      yield* Effect.forkDetach(
        uploadHighlightImage(ctx, {
          id: imageId,
          bytes: bytesBase64,
          mimeType,
          description: attrs.alt ?? "",
          fileName: "highlight-image.png",
          isReference: true,
          originalUrl,
          ...(ctx.userId !== undefined && { expectedUserId: ctx.userId }),
        }),
        { startImmediately: true },
      );
    }).pipe(
      Effect.catchCause((cause) =>
        Effect.sync(() => reportImageError(ctx, Cause.squash(cause))),
      ),
    ),
  );
}

/**
 * Makes the links of the content absolute, and gives each image of the content
 * a content id. The images go into the cache and upload in the background.
 * Rule W: the images are a step of the user's highlight save, so they finish
 * also after the tooltip closes.
 */
export function processFormattedHighlightContentEffect(
  ctx: FormattedContentContext,
  node: JSONContent,
): Effect.Effect<void, unknown> {
  return Effect.uninterruptible(
    Effect.gen(function* () {
      const { attrs } = node;
      if (attrs?.src) {
        attrs.src = resolveContentUrl(ctx, attrs.src);
      }
      if (attrs?.href) {
        attrs.href = resolveContentUrl(ctx, attrs.href);
      }
      for (const mark of node.marks ?? []) {
        if (mark.attrs?.href) {
          mark.attrs.href = resolveContentUrl(ctx, mark.attrs.href);
        }
      }

      if (node.type === "image" && attrs?.src) {
        const imageId = yield* Effect.tryPromise({
          try: () => ctx.deps.bgModules.pageInteractions.generateContentId(),
          catch: (error) => error,
        });
        yield* storeHighlightImage(ctx, { attrs, imageId });
      }

      for (const child of node.content ?? []) {
        yield* processFormattedHighlightContentEffect(ctx, child);
      }
    }),
  );
}
