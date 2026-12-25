import { Effect } from "effect";
import { attempt } from "../../core/utils/attempt";
import { extractHtmlText } from "../../core/utils/extract-html-text";

export function asText(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const normalized = value.trim();
  return normalized || undefined;
}

export function getMetadataSummaryText(
  metadata: Record<string, unknown>,
): string | undefined {
  return asText(
    [
      metadata.title,
      metadata.subtitle,
      metadata.description,
      metadata.abstract,
      metadata.caption,
      metadata.text,
      metadata.full_text,
      metadata.article_body,
      metadata.og_description,
      metadata.quote_post,
      metadata.quote_tweet,
      metadata.keywords,
      metadata.author_name,
      metadata.author,
      metadata.page_title,
    ]
      .flatMap((value) => asText(value) ?? [])
      .join("\n\n"),
  );
}

/** A longer text exceeds the context of some models, and the summary fails. */
const PAGE_SUMMARY_SOURCE_LIMIT = 200_000;

/**
 * A page can have a body without text, for example an app that needs a script.
 * Its title and description are then all that a summary can use.
 */
export function getPageSummaryText(
  metadata: Record<string, unknown>,
): Effect.Effect<string | undefined, unknown> {
  return Effect.gen(function* () {
    const metadataText = getMetadataSummaryText(metadata);
    const html = asText(metadata.html);
    const bodyText =
      html && !asText(metadata.full_text)
        ? yield* attempt(() => extractHtmlText(html))
        : undefined;
    return asText(
      [metadataText, bodyText]
        .filter(Boolean)
        .join("\n\n")
        .slice(0, PAGE_SUMMARY_SOURCE_LIMIT),
    );
  });
}
