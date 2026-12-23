import type {
  TextChunkSelectorEntity,
  TextSelectorEntity,
} from "@app/common/features/page-interactions/types";

/** Add a text fragment, so that the browser scrolls to the quote. */
export function appendHighlightFragment(
  url: string,
  selector: TextSelectorEntity | TextChunkSelectorEntity,
): string {
  const { quote } = selector;
  if (!quote) {
    return url;
  }

  const prefix = "prefix" in selector ? selector.prefix : undefined;
  const suffix = "suffix" in selector ? selector.suffix : undefined;

  let fragment = ":~:text=";
  if (prefix) {
    fragment += encodeURIComponent(prefix) + "-,";
  }
  fragment += encodeURIComponent(quote);
  if (suffix) {
    fragment += ",-" + encodeURIComponent(suffix);
  }

  const [baseUrl, existingHash] = url.split("#");
  if (existingHash) {
    return `${baseUrl}#${existingHash}${fragment}`;
  }
  return `${baseUrl}#${fragment}`;
}
